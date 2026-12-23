// Checkpoint the existing BARI "frames" command at native range boundaries.
// Paths come from the agent and absolute frame indices, never from a manifest.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {constants, copyFileSync, linkSync, lstatSync, mkdirSync, readFileSync, writeFileSync,
  realpathSync} from 'node:fs';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {args, freshOutput, json, localFile, number} from '../.agents/skills/motionlab/scripts/lib.mjs';
import {attachScene3dAnchors} from '../.agents/skills/motionlab/assets/scene3d-layer.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const serial = i => String(i).padStart(6,'0');
const frameName = i => 'frame_'+serial(i)+'.png';
const requireThat = (ok, message) => { if (!ok) throw Error(message); };
const digest = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);

// BARI's seed is u64. Preserve the original integer even beyond 2^53.
function parse(data) {
  return JSON.parse(data, (key,value,context)=>{
    if(key==='seed' && typeof value==='number' && !Number.isSafeInteger(value)) {
      requireThat(context?.source && /^\d+$/.test(context.source) && JSON.rawJSON,
        'Large seed needs a Node runtime with lossless JSON support');
      return JSON.rawJSON(context.source);
    }
    return value;
  });
}

export function planRanges(input) {
  const allowed = new Set(['engine','scene','out','reuse','anchors','occlusion','fps','start',
    'count','chunk','threads','width','height','preset','low-priority','pause-ms']);
  for(const name of Object.keys(input)) requireThat(allowed.has(name),'Unknown option --'+name);
  const integer = (name, fallback, min, max) => {
    const value = input[name] ?? fallback;
    requireThat(/^\d+$/.test(String(value)), 'Expected integer --'+name);
    return number(value,undefined,min,max,true);
  };
  const preset=input.preset ?? 'preview';
  requireThat(['preview','final'].includes(preset),'Use --preset preview or final');
  const width=integer('width',preset==='preview'?640:1920,1,8192);
  const height=integer('height',preset==='preview'?360:1080,1,8192);
  requireThat(width*height<=8*1024*1024,'BARI pixel budget exceeded');
  const fps=integer('fps',undefined,1,240), start=integer('start',0,0,0xffffffff);
  const count=integer('count',undefined,1,4096), chunk=integer('chunk',24,1,4096);
  const threads=integer('threads',undefined,1,64);
  // Scheduling does not alter pixels or invalidate an otherwise reusable range.
  const pauseMs=integer('pause-ms',0,0,60000);
  const priority=input['low-priority']??'no';
  requireThat(['yes','no'].includes(priority),'Use --low-priority yes or no');
  requireThat((start+count-1)/fps<=10000000,'BARI time limit exceeded');
  const occlusion=input.occlusion ?? (input.anchors?'yes':'no');
  requireThat(['yes','no'].includes(occlusion) && (occlusion==='no'||input.anchors),
    'Use --occlusion yes only with --anchors');
  const ranges=[];
  for(let at=start;at<start+count;at+=chunk) ranges.push({start:at,count:Math.min(chunk,start+count-at)});
  return {settings:{preset,width,height,fps,threads,occlusion},start,count,ranges,pauseMs,lowPriority:priority==='yes'};
}

function regular(file, limit) {
  const info=lstatSync(file);
  requireThat(info.isFile() && info.size>0 && info.size<=limit,'Invalid local file '+file);
  return readFileSync(file);
}

function directory(path) {
  requireThat(lstatSync(path).isDirectory() && relative(path,realpathSync(path))==='',
    'Expected a real directory, not a link: '+path);
  return path;
}

function localPath(path) {
  // Never resolve a UNC or device path. Absolute Windows inputs need a drive.
  requireThat(typeof path==='string' && path.length && !/^[\\/]{2}/.test(path) &&
    !/^[a-z]:[^\\/]/i.test(path) &&
    (process.platform!=='win32' || (!/^[\\/]/.test(path) && !path.slice(2).includes(':'))),
    'Only local paths are supported');
  return path;
}

// Some Windows sandboxes and removable volumes disallow hard links. Both
// operations require an unused name. Never relax the no-overwrite policy.
function publish(source,dest,expected) {
  try {linkSync(source,dest);}
  catch(error) {
    if(!['EPERM','EACCES','EXDEV','ENOTSUP','ENOSYS'].includes(error.code)) throw error;
    copyFileSync(source,dest,constants.COPYFILE_EXCL);
  }
  requireThat(hash(regular(dest,40<<20))===expected,'Changed before publish: '+dest);
}

// A copy to manifest.json could expose half a file on interruption. The
// Windows fallback uses File.Move's same-directory, no-replacement semantics.
function finishManifest(source,dest) {
  try {linkSync(source,dest);}
  catch(error) {
    if(process.platform!=='win32' || !['EPERM','EACCES','ENOTSUP','ENOSYS'].includes(error.code)) throw error;
    const powershell=join(localPath(process.env.SystemRoot),'System32','WindowsPowerShell','v1.0','powershell.exe');
    const child=spawnSync(powershell,['-NoProfile','-NonInteractive','-Command',
      "$ErrorActionPreference='Stop'; [IO.File]::Move($env:ML_READY, $env:ML_FINAL)"],{
      env:{...process.env,ML_READY:source,ML_FINAL:dest},windowsHide:true,encoding:'utf8',timeout:15000});
    if(child.error || child.status!==0) throw Error(child.error?.message || child.stderr || 'Cannot publish manifest');
  }
}

function previous(out, reuse) {
  if(!reuse) return;
  const root=directory(resolve('projects'));
  const parts=relative(root,resolve(reuse)), target=relative(root,resolve(out));
  requireThat(!isAbsolute(parts) && !parts.startsWith('..') && parts.includes(sep) &&
    parts.split(sep)[0]===target.split(sep)[0],'Reuse must belong to the same local project');
  const old=parts.split(sep).reduce((base,part)=>directory(join(base,part)),root);
  const nested=relative(old,resolve(out));
  requireThat(nested==='..'||nested.startsWith('..'+sep),'Choose an output outside the previous run');
  requireThat(regular(join(old,'.motionlab-owned'),256).toString()==='MotionLab local video output\n',
    'Not a MotionLab run');
  return directory(join(old,'.parts'));
}

function bari(engine,argv) {
  const child=spawnSync(engine,[...argv,'--json'],{windowsHide:true,encoding:'utf8',maxBuffer:32<<20});
  if(child.error || child.status!==0) throw Error(child.error?.message || child.stderr || child.stdout || 'BARI failed');
  return parse(child.stdout);
}

function identify(engine,scene,anchors,settings) {
  const exe_sha256=hash(regular(engine,256<<20));
  const points=anchors?regular(anchors,1<<20):null;
  const names=points?parse(points).anchors?.map(p=>p.name).sort():[];
  requireThat(!points || (names?.length && new Set(names).size===names.length &&
    names.every(name=>typeof name==='string' && name.trim())),'Invalid anchor names');
  const info=bari(engine,['inspect',scene]);
  requireThat(info.backend==='cpu' && info.version===1 && digest(info.source_sha256) &&
    digest(info.geometry_sha256) && Array.isArray(info.source_files),'Unsupported BARI inspect response');
  return {...settings,backend:info.backend,scene_version:info.version,seed:info.seed,
    source_sha256:info.source_sha256,geometry_sha256:info.geometry_sha256,source_files:info.source_files,
    exe_sha256,anchor_names:names,anchor_input_sha256:points?hash(points):null};
}

function decode(dir,{start,count}) {
  // BARI supports absolute indices beyond image2's signed 32-bit counter.
  if(start+count-1>=0x7fffffff) {
    for(let i=0;i<count;i++) decodePng(['-pattern_type','none','-i',join(dir,frameName(start+i))],start+i,1);
    return;
  }
  decodePng(['-start_number',String(start),'-start_number_range','1',
    '-i',join(dir.replaceAll('%','%%'),'frame_%06d.png')],start,count);
}

function decodePng(input,start,count) {
  const result=spawnSync(process.env.MOTIONLAB_FFMPEG||'ffmpeg',[
    '-nostdin','-v','error','-xerror','-protocol_whitelist','file,pipe',
    '-f','image2','-c:v','png',...input,'-frames:v',String(count),'-fps_mode','passthrough',
    '-progress','pipe:1','-f','null','-'
  ],{windowsHide:true,encoding:'utf8',timeout:120000,maxBuffer:2<<20});
  const total=result.stdout?.match(/^frame=\d+/gm)?.at(-1);
  requireThat(!result.error && result.status===0 && !result.stderr && total==='frame='+count &&
    result.stdout.trimEnd().endsWith('progress=end'),
    'Incomplete PNG decode at '+start+': '+(result.error?.message || result.stderr || total));
}

function verify(dir,identity,range,seal,decodePixels) {
  const manifest=regular(join(dir,'manifest.json'),32<<20);
  requireThat(hash(manifest)===seal.manifest,'Manifest changed');
  const m=parse(manifest);
  const {anchor_input_sha256,anchor_names,occlusion,...fields}=identity;
  for(const [k,v] of Object.entries({...fields,...range,version:1}))
    requireThat(JSON.stringify(m[k])===JSON.stringify(v),'Different BARI field '+k);
  requireThat(Array.isArray(m.frames) && m.frames.length===range.count,'Invalid frame count');
  let sidecar;
  if(anchor_input_sha256) {
    const data=regular(join(dir,'anchors.json'),128<<20);
    requireThat(hash(data)===seal.anchors,'Projection data changed');
    sidecar=parse(data);
    requireThat(sidecar.anchor_input_sha256===anchor_input_sha256,'Anchor source changed');
    const project=attachScene3dAnchors(m,sidecar);
    for(const f of sidecar.frames) {
      requireThat(JSON.stringify(Object.keys(f.points).sort())===JSON.stringify(anchor_names),
        'Missing or unexpected anchor at '+f.index);
      for(const name of anchor_names) {
        const p=project(f.index,name);
        if(p) requireThat(p.occluded===(occlusion==='yes'?false:null),'Unverified visible point');
      }
    }
  } else requireThat(seal.anchors===null,'Unexpected projection data');
  for(const [i,f] of m.frames.entries()) {
    const index=range.start+i, path=frameName(index);
    requireThat(f.index===index && f.time===index/m.fps && f.path===path,'Frame mismatch at '+index);
    const png=regular(join(dir,path),40<<20);
    requireThat(png.length===f.bytes && hash(png)===f.sha256 &&
      png.subarray(0,8).toString('hex')==='89504e470d0a1a0a' &&
      png.readUInt32BE(16)===m.width && png.readUInt32BE(20)===m.height,'Invalid frame '+index);
  }
  if(decodePixels) decode(dir,range);
  return {m,sidecar};
}

// Workbench deliberately disallows fetch. Ship only verified projection data as a local module.
export function packAnchors(input,check=false) {
  const root=directory(resolve('projects'));
  const rel=relative(root,resolve(localPath(input)));
  requireThat(!isAbsolute(rel) && !rel.startsWith('..') && rel.includes(sep),
    'Choose a frame directory under projects/<title>');
  const dir=rel.split(sep).reduce((base,part)=>directory(join(base,part)),root);
  const m=parse(regular(join(dir,'manifest.json'),32<<20));
  const sidecar=parse(regular(join(dir,'anchors.json'),128<<20));
  const project=attachScene3dAnchors(m,sidecar);
  const names=Object.keys(sidecar.frames[0].points).sort();
  requireThat(names.length>0 && names.length<=256,'Expected 1..256 anchors');
  const frames=m.frames.map(({path,index,time,sha256,bytes},i)=>{
    // attachScene3dAnchors has checked both paths against the absolute index.
    const png=regular(join(dir,frameName(index)),40<<20);
    requireThat(png.length===bytes && hash(png)===sha256,'PNG changed at frame '+index);
    requireThat(JSON.stringify(Object.keys(sidecar.frames[i].points).sort())===JSON.stringify(names),
      'Anchor names changed at frame '+index);
    for(const name of names) project(index,name);
    return {path,index,time,sha256};
  });
  decode(dir,{start:m.start,count:m.count});
  const {version,width,height,fps,start,count,source_sha256,exe_sha256}=m;
  const manifest={version,width,height,fps,start,count,source_sha256,exe_sha256,frames};
  const asData=value=>'JSON.parse('+JSON.stringify(JSON.stringify(value))+')';
  const code='export const manifest='+asData(manifest)+';\nexport const sidecar='+asData(sidecar)+';\n';
  const path=join(dir,'projection.mjs');
  if(check) requireThat(regular(path,256<<20).equals(Buffer.from(code)),'Stale projection module');
  else writeFileSync(path,code,{flag:'wx'});
  return {path,count,checked:check};
}

function restore(old,key,identity,range) {
  const dir=directory(join(old,serial(range.start)));
  const seal=parse(regular(join(dir,'checkpoint.json'),2048));
  requireThat(seal.key===key,'Different render inputs');
  verify(dir,identity,range,seal,true);
  return {dir,seal};
}

export function renderSequence(input,progress=()=>{}) {
  const {settings,start,count,ranges,pauseMs,lowPriority}=planRanges(input);
  for(const k of ['out','reuse','engine','scene','anchors']) if(input[k]!==undefined) localPath(input[k]);
  requireThat(input.out && input.scene && input.engine && isAbsolute(input.engine),
    'Supply --scene, --out and an absolute path to a trusted --engine');
  const engine=localPath(localFile(input.engine)), scene=localPath(localFile(input.scene));
  const anchors=input.anchors?localPath(localFile(input.anchors)):null;
  const old=previous(input.out,input.reuse);
  const identity=identify(engine,scene,anchors,settings);
  const out=freshOutput(input.out), parts=join(out,'.parts');
  mkdirSync(parts);
  const frames=[],projections=[],misses=[];
  let reused=0, first, firstSidecar;
  for(const range of ranges) {
    const key=hash(JSON.stringify({version:1,identity,range}));
    const dir=join(parts,serial(range.start));
    let prior,seal;
    if(old) {
      try {prior=restore(old,key,identity,range);}
      catch(error) { misses.push({start:range.start,reason:error.code||error.message}); }
    }
    if(prior) {
      mkdirSync(dir);
      const paths=['manifest.json',...(anchors?['anchors.json']:[])];
      for(let i=0;i<range.count;i++) paths.push(frameName(range.start+i));
      for(const name of paths) copyFileSync(join(prior.dir,name),join(dir,name),constants.COPYFILE_EXCL);
      seal=prior.seal;
      reused+=range.count;
    } else {
      const {occlusion,...params}=settings;
      const options=Object.entries({...params,...range}).flatMap(([k,v])=>['--'+k,String(v)]);
      if(lowPriority) options.push('--low-priority');
      if(anchors) options.push('--anchors',anchors);
      if(occlusion==='yes') options.push('--anchor-occlusion');
      const result=bari(engine,['frames',scene,...options,'--out',dir]);
      requireThat(result.ok && digest(result.manifest_sha256),'Missing BARI frame receipt');
      seal={key,manifest:result.manifest_sha256,anchors:anchors?hash(regular(join(dir,'anchors.json'),128<<20)):null};
    }
    // Recheck the bytes in the new run. An old or partially copied range is never published.
    // Restored ranges were decoded before copying. Their manifest, points
    // and every compressed PNG must match the same bytes in this run.
    const {m,sidecar}=verify(directory(dir),identity,range,seal,!prior);
    json(join(dir,'checkpoint.json'),seal);
    first??=m; firstSidecar??=sidecar;
    frames.push(...m.frames);
    if(sidecar) projections.push(...sidecar.frames);
    progress({...range,reused:Boolean(prior)});
    if(!prior && pauseMs && range.start+range.count<start+count){
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,pauseMs);
    }
  }
  requireThat(JSON.stringify(identify(engine,scene,anchors,settings))===JSON.stringify(identity),
    'Inputs changed during render. Start a new run with --reuse.');
  // Link within this new run only. No previous take can mutate this one.
  for(const range of ranges) {
    const dir=directory(join(parts,serial(range.start)));
    for(let i=0;i<range.count;i++) {
      const f=frames[range.start-start+i];
      publish(join(dir,f.path),join(out,f.path),f.sha256);
    }
  }
  if(anchors) json(join(out,'anchors.json'),{...firstSidecar,start,count,frames:projections});
  const complete=join(parts,'complete.json');
  json(complete,{...first,start,count,frames,prepare_ms:undefined});
  const manifest_sha256=hash(readFileSync(complete));
  finishManifest(complete,join(out,'manifest.json'));
  return {out,start,count,reused,rendered:count-reused,misses,manifest_sha256};
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try {
    const input=args();
    if(input.pack) {
      requireThat(Object.keys(input).every(k=>['pack','check'].includes(k)) &&
        [undefined,'yes'].includes(input.check),'Use --pack <frames> [--check yes]');
      console.log(JSON.stringify(packAnchors(input.pack,input.check==='yes')));
    } else console.log(JSON.stringify(renderSequence(input,range=>console.error(JSON.stringify(range)))));
  }
  catch(error) {console.error(error.message);process.exitCode=1;}
}
