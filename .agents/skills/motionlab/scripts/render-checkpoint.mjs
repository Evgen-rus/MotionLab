// Opt-in, trusted local renders only. A digest detects stale/damaged data; it is not a signature.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {appendFileSync, closeSync, existsSync, linkSync, lstatSync, openSync,
  readFileSync, readSync, readdirSync, realpathSync, unlinkSync, writeFileSync} from 'node:fs';
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {release} from 'node:os';
import {crc32,inflateSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';

const scripts=dirname(fileURLToPath(import.meta.url));
const digest=data=>createHash('sha256').update(data).digest('hex');
const requireThat=(ok,reason)=>{if(!ok)throw Error(reason)};
const frameName=i=>String(i+1).padStart(4,'0')+'.png';
const journal='checkpoint.ndjson';
const inside=(root,path)=>{
 const rel=relative(root,path);
 return rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel);
};
function regular(path,limit) {
 const st=lstatSync(path);
 requireThat(st.isFile()&&st.size<=limit,'Invalid or oversized render input: '+basename(path));
 return st.size;
}
function directory(path){
 requireThat(lstatSync(path).isDirectory()&&!relative(path,realpathSync(path)),'Expected a local directory without links');
}
function hashFile(file){
 const size=regular(file,2**31),fd=openSync(file,'r'),hash=createHash('sha256');
 const buffer=Buffer.allocUnsafe(Math.min(1<<20,size+1));
 let count=0;
 try{
  for(let n;(n=readSync(fd,buffer,0,buffer.length))!==0;){
   count+=n;requireThat(count<=size,'File changed while hashing');hash.update(buffer.subarray(0,n));
  }
 }finally{closeSync(fd)}
 requireThat(count===size,'File changed while hashing');
 return hash.digest('hex');
}
function inventory(root){
 const files=new Map();
 let total=0,entries=0;
 function visit(dir,depth){
  requireThat(depth<=32,'Scene directory too deep');directory(dir);
  for(const name of readdirSync(dir).sort()){
   requireThat(++entries<=16384,'Too many scene entries');
   const file=join(dir,name);
   if(lstatSync(file).isDirectory()){visit(file,depth+1);continue}
   total+=regular(file,2**31);
   requireThat(total<=8*2**30,'Scene exceeds 8 GiB');
   files.set(relative(root,file),hashFile(file));
  }
 }
 visit(root,0);
 return {files,hash:digest(JSON.stringify([...files]))};
}
function oldRecords(old,header) {
 if(!old)return [];
 directory(old);
 requireThat(!existsSync(join(old,'checkpoint.invalid')),'This earlier attempt failed its visual controls');
 const file=join(old,journal);
 regular(file,2<<20);
 const data=readFileSync(file,'utf8');
 // Only a complete, newline-terminated record commits a PNG. Never use a path from the file.
 const [first,...lines]=data.slice(0,data.lastIndexOf('\n')+1).split('\n');lines.pop();
 if(first!==JSON.stringify(header))return [];
 return lines.slice(0,header.count).map((line,i)=>{
  try{
   const r=JSON.parse(line);
   if(r.frame===header.firstFrame+i&&r.key===header.key&&Number.isSafeInteger(r.bytes)&&
       r.bytes>0&&r.bytes<=20<<20&&/^[a-f0-9]{64}$/.test(r.sha256))return r;
  }catch{/* A damaged record is a cache miss. */}
  return null;
 });
}
// Chrome's non-interlaced, 8-bit RGB(A) screenshots only. Treat any other encoding as a miss.
// Bound decompression by the known viewport. Verify each scanline before committing a reused PNG.
function validImage(png,width,height){
 if(png.toString('hex',0,8)!=='89504e470d0a1a0a'||png.readUInt32BE(8)!==13||
    png.toString('ascii',12,16)!=='IHDR'||png.readUInt32BE(16)!==width||png.readUInt32BE(20)!==height||
    png[24]!==8||![2,6].includes(png[25])||png[26]||png[27]||png[28])return false;
 const blocks=[];
 for(let at=8;at<png.length;){
  const end=at+8+png.readUInt32BE(at),type=png.toString('ascii',at+4,at+8);
  if(end+4>png.length||crc32(png.subarray(at+4,end))!==png.readUInt32BE(end))return false;
  if(type==='IEND'){
   if(end+4!==png.length||end!==at+8||!blocks.length)return false;
   const stride=1+width*(png[25]===2?3:4);
   const raw=inflateSync(Buffer.concat(blocks),{maxOutputLength:stride*height});
   if(raw.length!==stride*height)return false;
   for(let i=0;i<raw.length;i+=stride)if(raw[i]>4)return false;
   return true;
  }
  if(type==='IDAT')blocks.push(png.subarray(at+8,end));
  else if(at!==8&&!['sRGB','pHYs','gAMA','cHRM'].includes(type))return false;
  at=end+4;
 }
 return false;
}
function candidate(dir,i,r,width,height){
 if(!r)return null;
 try{
  const file=join(dir,frameName(i));
  if(regular(file,20<<20)!==r.bytes||lstatSync(file).nlink!==1)return null;
  const png=readFileSync(file);
  if(png.length===r.bytes&&digest(png)===r.sha256&&validImage(png,width,height))return png;
 }catch{/* Missing, incomplete or linked images must be captured again. */}
 return null;
}

function verifyMovie(path,{width,height,fps,count},audio){
 const result=spawnSync(process.env.MOTIONLAB_FFPROBE||'ffprobe',[
  '-v','error','-protocol_whitelist','file,pipe','-show_entries',
  'stream=codec_type,width,height,time_base,duration_ts:frame=media_type,best_effort_timestamp',
  '-of','json',path
 ],{encoding:'utf8',maxBuffer:4<<20,timeout:120000,windowsHide:true});
 requireThat(!result.error&&result.status===0&&!result.stderr,'Cannot decode checkpoint export');
 const {streams,frames}=JSON.parse(result.stdout),video=streams[0];
 const pictures=frames.filter(f=>f.media_type==='video');
 requireThat(streams.length===(audio?2:1)&&video.codec_type==='video'&&video.width===width&&
  video.height===height&&pictures.length===count&&(!audio||(streams[1].codec_type==='audio'&&
  frames.some(f=>f.media_type==='audio'))),'Incomplete checkpoint export');
 const [num,den]=video.time_base.split('/').map(BigInt);
 const exact=(ticks,i)=>Number.isSafeInteger(ticks)&&BigInt(ticks)*num*BigInt(fps)===BigInt(i)*den;
 requireThat(exact(video.duration_ts,count)&&pictures.every((f,i)=>exact(f.best_effort_timestamp,i)),
  'Incorrect frame timing in checkpoint export');
}

// The finished name must never point at a partial copy. Both operations refuse replacement.
function finish(staged,output){
 try{linkSync(staged,output)}
 catch(error){
  if(process.platform!=='win32'||!['EPERM','EXDEV','EACCES','ENOSYS','ENOTSUP'].includes(error.code))throw error;
  const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const move=spawnSync(exe,['-NoProfile','-NonInteractive','-Command',
   "$ErrorActionPreference='Stop'; [IO.File]::Move($env:ML_STAGED, $env:ML_FINAL)"],
   {env:{...process.env,ML_STAGED:staged,ML_FINAL:output},windowsHide:true,timeout:15000});
  requireThat(!move.error&&move.status===0,'Cannot publish checked movie');return;
 }
 unlinkSync(staged);
}

export function createCheckpoint({source,out,reuse,jobPath,jobBytes,audio,clip}){
 const root=dirname(source),projects=resolve('projects'),parts=relative(projects,source).split(sep);
 requireThat(inside(projects,source)&&parts.length>=3,'Keep the scene in projects/<title>/<scene> for checkpointing');
 const project=join(projects,parts[0]);
 directory(projects);directory(project);directory(root);
 requireThat(out,'Missing --out');
 for(const name of [out,reuse].filter(Boolean)){
  requireThat(!/^[\\/]{2}/.test(name)&&!(/^[a-z]:[^\\/]/i.test(name))&&
   (process.platform!=='win32'||!name.replace(/^[a-z]:/i,'').includes(':')),'Expected local paths');
 }
 const target=resolve(out),old=reuse&&resolve(reuse);
 const separate=(a,b)=>!inside(a,b)&&!inside(b,a);
 for(const folder of [target,old].filter(Boolean)){
  requireThat(inside(project,folder)&&separate(root,folder),'Keep render folders outside the scene in the same project');
 }
 if(old){
  requireThat(separate(old,target),'Choose a fresh sibling output, outside the earlier render');
  directory(old);
  const marker=join(old,'.motionlab-owned');
  regular(marker,256);
  requireThat(readFileSync(marker,'utf8')==='MotionLab local video output\n','Not a MotionLab render');
 }
 if(!clip)requireThat(jobPath&&inside(project,jobPath)&&jobBytes,'Full checkpoints require an approved project --job');
 const initial=inventory(root);
 const sound=audio?hashFile(audio):null;
 const toolFiles=['render.mjs','render-checkpoint.mjs','lib.mjs','node_modules/playwright-core/package.json'];
 const tools=toolFiles.map(f=>hashFile(join(scripts,f)));
 const receipts=[],stats={reused:0,captured:0,controls:0};
 let header,records,executable,browserHash,previousHit=false,next;
 const path=join(target,journal);
 function unchanged(){
  directory(target);
  requireThat(!audio||hashFile(audio)===sound,'Audio changed during rendering');
  requireThat(hashFile(executable)===browserHash&&toolFiles.every((f,i)=>hashFile(join(scripts,f))===tools[i]),
   'Renderer changed during rendering');
  requireThat(inventory(root).hash===initial.hash,'Scene assets changed during rendering');
 }
 return {
  stats,
  checkResource(file,bytes){
   requireThat(initial.files.get(relative(root,file))===digest(bytes),'Scene asset changed: '+basename(file));
  },
  begin(clock,runtime,binary){
   executable=realpathSync(resolve(binary));browserHash=hashFile(executable);
   const key=digest(JSON.stringify({version:1,source:relative(project,source),tree:initial.hash,
    clock,runtime,executable,browserHash,tools,node:process.version,os:[process.platform,process.arch,release()]}));
   header={version:1,key,...clock};
   records=oldRecords(old,header);
   writeFileSync(path,JSON.stringify(header)+'\n',{flag:'wx'});
  },
  async capture(i,shoot){
   const {width,height,fps,firstFrame,key}=header;
   const png=i===0?candidate(old,0,records[0],width,height):next;
   next=candidate(old,i+1,records[i+1],width,height);
   // Every seek still runs. Compare the first and last cached poses and roughly one per second.
   const control=png&&(!previousHit||i%fps===0||!next);
   previousHit=Boolean(png);
   if(control){
    if(!(await shoot()).equals(png)){
     writeFileSync(join(target,'checkpoint.invalid'),'Non-repeatable frame\n',{flag:'wx'});
     throw Error('Fresh control differs at frame '+(firstFrame+i)+'. Check determinism and render without --reuse');
    }
    stats.controls++;
   }
   const bytes=png||await shoot();
   if(png&&!control)stats.reused++;else stats.captured++;
   const receipt={key,frame:firstFrame+i,bytes:bytes.length,sha256:digest(bytes)};
   writeFileSync(join(target,frameName(i)),bytes,{flag:'wx'});
   appendFileSync(path,JSON.stringify(receipt)+'\n');
   receipts.push(receipt);
  },
  publish(staged,output){
   const expected=hashFile(staged);
   verifyMovie(staged,header,audio);
   requireThat(receipts.length===header.count,'Incomplete checkpoint set');
   for(const [i,r] of receipts.entries()){
    requireThat(hashFile(join(target,frameName(i)))===r.sha256,'PNG changed during rendering');
   }
   unchanged();
   requireThat(hashFile(staged)===expected,'Staged movie changed during validation');
   requireThat(!jobPath||readFileSync(jobPath).equals(jobBytes),'Job or approval changed during rendering');
   finish(staged,output);
  }
 };
}
