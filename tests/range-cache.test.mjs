import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {crc32, deflateSync} from 'node:zlib';
import {createCheckpoint} from '../.agents/skills/motionlab/scripts/render-checkpoint.mjs';
import {freshOutput} from '../.agents/skills/motionlab/scripts/lib.mjs';

const cli=fileURLToPath(new URL('../.agents/skills/motionlab/scripts/render.mjs',import.meta.url));
const frame=i=>String(i+1).padStart(4,'0')+'.png';
const read=p=>JSON.parse(readFileSync(p,'utf8'));
function png(value){
 const chunk=(name,data)=>{
  const out=Buffer.alloc(data.length+12);
  out.writeUInt32BE(data.length);
  out.write(name,4);
  data.copy(out,8);
  out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);
  return out;
 };
 const header=Buffer.alloc(13);
 header.writeUInt32BE(64);header.writeUInt32BE(64,4);header[8]=8;header[9]=2;
 const row=Buffer.alloc(1+64*3,value);row[0]=0;
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
  chunk('IDAT',deflateSync(Buffer.concat(Array(64).fill(row)))),chunk('IEND',Buffer.alloc(0))]);
}

function fixture(t){
 const prev=process.cwd(),root=mkdtempSync(join(realpathSync(tmpdir()),'motionlab-cache-'));
 process.chdir(root);
 t.after(()=>{
  process.chdir(prev);
  assert.equal(realpathSync(root),root);
  assert.equal(dirname(root),realpathSync(tmpdir()));
  rmSync(root,{recursive:true,force:true});
 });
 const path=name=>join(root,'projects','Мультфильм',name);
 const source=path('scene/index.html'),ranges=path('ranges.json'),asset=path('scene/plate.png');
 const jobPath=path('job.json');
 mkdirSync(dirname(source),{recursive:true});
 writeFileSync(asset,png(78));
 writeFileSync(source,`<!doctype html><style>body{margin:0}</style><canvas width="64" height="64"></canvas>
 <script>
 window.__video={duration:3,fps:10,size:[64,64],async seek(t){
  const i=Math.round(t*10),g=document.querySelector('canvas').getContext('2d');
  if(i>=10&&i<20){
   const img=new Image();img.src='plate.png';await img.decode();g.drawImage(img,0,0);
  }else {g.fillStyle='rgb('+i+',52,93)';g.fillRect(0,0,64,64)}
 }};
 </script>`);
 const setPlan=assets=>writeFileSync(ranges,JSON.stringify({version:1,assets}));
 setPlan({'plate.png':[[10,20]]});
 writeFileSync(jobPath,JSON.stringify({stage:'approved',approval:{source:'scene/index.html',message:'cache test fixture'}}));
 const run=async(name,{firstFrame=0,count=30,reuse,runtime='one',fps=10,width=64,cache=true,
  file=ranges,src=source,color=0}={})=>{
  const out=path(name),clip=count!==30;
  const cp=createCheckpoint({source:src,out,reuse,cache,ranges:file,clip,jobPath,jobBytes:readFileSync(jobPath)});
  freshOutput(out);
  cp.begin({width,height:64,fps,duration:3,firstFrame,count,clip},{chrome:runtime},process.execPath);
  const captured=[];
  for(let i=0;i<count;i++){
   const f=firstFrame+i;
   cp.beforeSeek(f);
   if(f>=10&&f<20)cp.checkResource(asset,readFileSync(asset));
   await cp.capture(i,()=>{captured.push(f);return png(f+(f>=10&&f<20?color:0))});
  }
  return {...cp.stats,captured};
 };
 return {path,run,source,asset,setPlan,ranges,jobPath};
}

test('a differing visual control redraws the unchecked interval and the next second without accepting stale pixels',async t=>{
 const {run,path,source,ranges,jobPath}=fixture(t);
 await run('base');
 const out=path('changed'),cp=createCheckpoint({source,out,reuse:path('base'),cache:true,ranges,
  clip:false,jobPath,jobBytes:readFileSync(jobPath)});
 freshOutput(out);
 cp.begin({width:64,height:64,fps:10,duration:3,firstFrame:0,count:30,clip:false},{chrome:'one'},process.execPath);
 const actual=n=>png(n+(n>=1&&n<20?1:0));
 const retaken=[];
 for(let i=0;i<30;i++){
  cp.beforeSeek(i);
  await cp.capture(i,()=>actual(i),j=>{retaken.push(j);return actual(j)});
  if(i===9)assert.ok(!existsSync(join(out,frame(1))));
 }
 assert.deepEqual(retaken,[1,2,3,4,5,6,7,8,9]);
 assert.equal(cp.stats.mismatches,1);assert.equal(cp.stats.reused,8);
 for(let i=0;i<30;i++)assert.deepEqual(readFileSync(join(out,frame(i))),actual(i));
});

test('absolute frame cache joins clips, controls both sides of every seam and repairs torn inputs',async t=>{
 const {run,path}=fixture(t);
 await run('left',{firstFrame:3,count:12});
 await run('right',{firstFrame:15,count:12});
 const reuse=[path('left'),path('right')].join('|');
 const result=await run('movie',{reuse});
 assert.deepEqual(result.captured,[0,1,2,3,10,14,15,20,26,27,28,29]);
 assert.equal(result.reused,18);
 for(let i=0;i<30;i++)assert.deepEqual(readFileSync(join(path('movie'),frame(i))),png(i));
 const p=join(path('left'),frame(4));
 writeFileSync(p,'torn');
 const repair=await run('repair',{reuse});
 assert.deepEqual(repair.captured,[0,1,2,3,6,7,8,10,14,15,20,26,27,28,29]);
 assert.equal(readFileSync(p,'utf8'),'torn');
 const overlap=await run('overlap',{reuse:reuse+'|'+path('movie')});
 assert.deepEqual(readFileSync(join(path('overlap'),frame(7))),png(7));
 assert.ok(overlap.controls>result.controls);
});

test('changing one declared plate invalidates its own frames and controls on each side',async t=>{
 const {run,path,asset,ranges,source}=fixture(t);
 await run('base');
 const reuse=path('base');
 writeFileSync(asset,png(110));
 const changed=await run('changed',{reuse,color:10});
 assert.deepEqual(changed.captured,[0,9,10,11,12,13,14,15,16,17,18,19,20,29]);
 assert.equal(changed.controls,4);
 for(let i=0;i<30;i++)assert.deepEqual(readFileSync(join(path('changed'),frame(i))),png(i+(i>=10&&i<20?10:0)));
 writeFileSync(asset,png(78));
 assert.equal((await run('again',{reuse})).reused,26);
 assert.equal((await run('chrome',{reuse,runtime:'two'})).reused,0);
 assert.equal((await run('fps',{reuse,fps:12})).reused,0);
 assert.equal((await run('dimensions',{reuse,width:80})).reused,0);
 assert.equal((await run('no-plan',{reuse,file:null})).reused,0);
 writeFileSync(ranges,readFileSync(ranges,'utf8')+' ');
 assert.equal((await run('plan',{reuse})).reused,0);
 writeFileSync(ranges,readFileSync(ranges,'utf8').trim());
 writeFileSync(path('scene/test.ttf'),'font A');
 await run('font-a');
 writeFileSync(path('scene/test.ttf'),'font B');
 assert.equal((await run('font-b',{reuse:path('font-a')})).reused,0);
 writeFileSync(source,readFileSync(source,'utf8')+' ');
 assert.equal((await run('markup',{reuse:path('font-b')})).reused,0);
});

test('declared ranges fail closed on undeclared reads, untrusted paths and incompatible attempts',async t=>{
 const {run,path,setPlan}=fixture(t);
 await run('base');
 const reuse=path('base');
 await assert.rejects(run('bad-mode',{cache:false}),/--ranges requires/);
 await assert.rejects(run('empty',{reuse:reuse+'|'}),/earlier renders/);
 await assert.rejects(run('other',{reuse:reuse+'|'+path('../other/out')}),/same project/);
 await assert.rejects(run('nested',{reuse:reuse+'|'+path('scene')}),/outside the scene/);
 await assert.rejects(run('bad-file',{file:path('scene/plate.png')}),/outside the scene/);
 setPlan({'index.html':[[0,10]]});
 await assert.rejects(run('html'),/raster asset/);
 setPlan({'plate.png':[[10,15],[14,16]]});
 await assert.rejects(run('overlap'),/overlapping/);
 setPlan({'plate.png':[[10,31]]});
 await assert.rejects(run('too-long'),/exceeds scene/);
 setPlan({'plate.png':[[11,20]]});
 await assert.rejects(run('late',{reuse}),/outside declared/);
 setPlan({'plate.png':[[10,20]]});
 await assert.rejects(run('nondeterministic',{reuse,color:10}),/Fresh control differs/);
 assert.ok(existsSync(path('nondeterministic/checkpoint.invalid')));
 await assert.rejects(run('bad-source',{reuse:path('nondeterministic')}),/failed its visual controls/);
});

test('real browser reuses preview frames in an approved film and limits a local edit to one shot',{timeout:100000},t=>{
 const {source,jobPath,path,ranges,asset}=fixture(t);
 const render=(name,...args)=>{
  const r=spawnSync(process.execPath,[cli,'--in',source,'--out',path(name),'--cache','yes','--ranges',ranges,...args],
   {windowsHide:true,encoding:'utf8',timeout:40000});
  assert.equal(r.status,0,r.error?.message||r.stderr||r.stdout);
  return read(path(name+'/frames.json')).checkpoint;
 };
 render('first','--clip','0,1.5');
 render('last','--clip','1.5,3');
 const film=render('full','--job',jobPath,'--reuse',path('first')+'|'+path('last'));
 assert.deepEqual(film,{reused:24,captured:6,controls:6});
 writeFileSync(asset,png(121));
 const edited=render('edited','--job',jobPath,'--reuse',path('full'));
 assert.deepEqual(edited,{reused:16,captured:14,controls:4});
 render('clean','--job',jobPath);
 for(let i=0;i<30;i++){
  const get=name=>readFileSync(join(path(name),frame(i)));
  assert.deepEqual(get('edited'),get('clean'));
  assert.equal(get('edited').equals(get('full')),i<10||i>=20);
 }
});
