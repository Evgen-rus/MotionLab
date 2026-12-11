import assert from 'node:assert/strict';
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {crc32} from 'node:zlib';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const cli=fileURLToPath(new URL('../.agents/skills/motionlab/scripts/render.mjs',import.meta.url));
const file=i=>String(i+1).padStart(4,'0')+'.png';
const json=p=>JSON.parse(readFileSync(p,'utf8'));
const marker='checkpoint.ndjson';
const options={timeout:150_000};
function fixture(t){
 const root=mkdtempSync(join(realpathSync(tmpdir()),'motionlab-render-'));
 t.after(()=>{
  assert.equal(realpathSync(root),root);
  assert.equal(dirname(root),realpathSync(tmpdir()));
  rmSync(root,{recursive:true,force:true});
 });
 const project=join(root,'projects','Опыт 25%'),scene=join(project,'сцена'),input=join(scene,'index.html');
 mkdirSync(join(scene,'data'),{recursive:true});
 const css=join(scene,'data','theme.css'),module=join(scene,'data','value.mjs');
 writeFileSync(css,'body{margin:0;background:#432}');writeFileSync(module,'export const base=4');
 writeFileSync(input,`<!doctype html><link rel="stylesheet" href="data/theme.css"><body><div style="position:absolute;width:12px;height:24px;background:#fed"></div>
 <script type="module">import {base} from './data/value.mjs';
 window.__video={size:[160,90],duration:4,fps:10,async seek(t){
   const shape=document.querySelector('div');shape.style.left=(base+Math.round(t*10)*3)+'px';
   shape.style.top=(Math.round(t*10)%7)+'px';
   await new Promise(done=>setTimeout(done,18));
 }}</script>`);
 const out=name=>join(project,name);
 const invoke=(name,...args)=>[cli,'--in',input,'--out',out(name),...args];
 const run=(name,...args)=>{
  const r=spawnSync(process.execPath,invoke(name,...args),{cwd:root,windowsHide:true,timeout:55000,encoding:'utf8'});
  assert.equal(r.status,0,r.error?.message||r.stderr||r.stdout);
  return json(join(out(name),'frames.json'));
 };
 const fail=(re,name,...args)=>{
  const r=spawnSync(process.execPath,invoke(name,...args),{cwd:root,windowsHide:true,timeout:55000,encoding:'utf8'});
  assert.notEqual(r.status,0);assert.match(r.stderr,re);
  for(const filename of ['video.mp4','preview.mp4','render.json','frames.json'])assert.ok(!existsSync(join(out(name),filename)));
 };
 const interrupt=(name,onFrame,...args)=>new Promise((yes,no)=>{
  const child=spawn(process.execPath,invoke(name,...args),{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let log='',done=false;
  const timer=setTimeout(()=>{child.kill();no(Error('Timed out: '+log))},50000);
  child.stdout.on('data',chunk=>{
   log+=chunk;
   if(!done&&log.includes('render 10/')){
    done=true;
    try{onFrame(child)}catch(error){child.kill();no(error)}
   }
  });
  child.stderr.on('data',chunk=>{log+=chunk});
  child.on('error',no);child.on('close',code=>{
   clearTimeout(timer);if(!done||code===0)no(Error('Expected interrupted render: '+log));else yes(log);
  });
 });
 function same(a,b,count){
  for(let i=0;i<count;i++)assert.ok(readFileSync(join(out(a),file(i))).equals(readFileSync(join(out(b),file(i)))),'Frame '+i);
 }
 return {root,project,scene,input,css,module,out,run,fail,interrupt,same};
}
const range=['--clip','0.51,2.71'];
const start=['--checkpoint','yes'];

test('HTML resume handles process termination, a torn receipt, corrupted PNG and replacement audio',options,async t=>{
 const {out,run,interrupt,same}=fixture(t);
 const part=out('part');
 await interrupt('part',child=>child.kill(),...range,...start);
 assert.ok(!existsSync(join(part,'preview.mp4')));
 const records=readFileSync(join(part,marker),'utf8').trim().split('\n').map(JSON.parse);
 assert.equal(records[0].firstFrame,6);
 assert.ok(records.length>=12&&records.length<23);
 const first=readFileSync(join(part,file(0)));
 // A PNG without a committed receipt and an unrelated partial write do not count.
 writeFileSync(join(part,file(3)),first);
 appendFileSync(join(part,marker),'{"frame":99,');
 const plain=run('plain',...range);
 assert.equal(plain.count,22);assert.equal(plain.start,.6);assert.ok(!plain.checkpoint);
 assert.ok(!existsSync(join(out('plain'),marker)));
 const resumed=run('continued',...range,'--reuse',part);
 assert.ok(resumed.checkpoint.reused>0);
 assert.equal(resumed.checkpoint.captured+resumed.checkpoint.reused,22);
 assert.ok(resumed.checkpoint.captured>=22-(records.length-1)+1);
 same('plain','continued',22);
 assert.ok(readFileSync(join(part,file(3))).equals(first),'old attempt is read only');
 // A single non-tonal noise burst at 0.9 s should occur at 0.3 s in a clip starting at frame 6.
 const sound=out('tick.wav');
 execFileSync(process.env.MOTIONLAB_FFMPEG||'ffmpeg',['-v','error','-n','-nostdin','-f','lavfi','-i',
  'anoisesrc=d=0.06:seed=61:r=48000','-af','adelay=900:all=1,apad,atrim=duration=4',sound],{windowsHide:true});
 const remix=run('remix',...range,'--reuse',out('continued'),'--audio',sound);
 assert.deepEqual(remix.checkpoint,{reused:18,captured:4,controls:4});
 same('plain','remix',22);
 const pcm=execFileSync(process.env.MOTIONLAB_FFMPEG||'ffmpeg',['-v','error','-xerror','-i',join(out('remix'),'preview.mp4'),
  '-map','0:a:0','-ac','1','-ar','48000','-f','s16le','pipe:1'],{windowsHide:true});
 let firstSample=-1;
 for(let i=0;i<pcm.length;i+=2)if(Math.abs(pcm.readInt16LE(i))>1000){firstSample=i/2;break}
 assert.ok(Math.abs(firstSample/48000-.3)<.01,'audio should follow the snapped clock');
 writeFileSync(join(out('continued'),file(1)),'bad');
 assert.ok(readFileSync(join(out('remix'),file(1))).equals(readFileSync(join(out('plain'),file(1)))));
});

test('HTML cache rejects stale assets, a changed clip clock and non-repeatable visual controls',options,t=>{
 const {out,input,css,module,run,fail}=fixture(t);
 const cold=run('take',...range,...start);assert.equal(cold.checkpoint.reused,0);
 const reuse=['--reuse',out('take')],original=readFileSync(css);
 writeFileSync(css,'body{margin:0;background:#5f8}');
 assert.equal(run('color',...range,...reuse).checkpoint.reused,0);
 assert.ok(!readFileSync(join(out('color'),file(0))).equals(readFileSync(join(out('take'),file(0)))));
 writeFileSync(css,original);
 const oldModule=readFileSync(module);writeFileSync(module,'export const base=17');
 assert.equal(run('code',...range,...reuse).checkpoint.reused,0);
 writeFileSync(module,oldModule);
 assert.equal(run('later','--clip','.61,2.81',...reuse).checkpoint.reused,0);
 const originalPage=readFileSync(input);
 writeFileSync(input,originalPage.toString().replace('base+Math.round','(8+base)+Math.round'));
 assert.equal(run('markup',...range,...reuse).checkpoint.reused,0);
 writeFileSync(input,originalPage);
 // Rewriting a trusted control PNG and its receipt together still triggers a fresh comparison.
 const journal=join(out('take'),marker),rows=readFileSync(journal,'utf8').trim().split('\n').map(JSON.parse);
 copyFileSync(join(out('take'),file(2)),join(out('take'),file(0)));
 rows[1]={...rows[3],frame:rows[1].frame};
 writeFileSync(journal,rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
 fail(/Fresh control differs/,'divergence',...range,...reuse);
 assert.ok(existsSync(join(out('divergence'),'checkpoint.invalid')));
});

test('HTML completion drops a broken deflate stream even with matching CRC and SHA, and checks real range ends',options,t=>{
 const {out,run,same}=fixture(t);
 const clip=['--clip','0,1.6'];
 run('original',...clip,...start);
 run('source',...clip,'--reuse',out('original'));
 const prev=out('source'),index=6,png=join(prev,file(index)),bytes=readFileSync(png);
 const offset=bytes.indexOf(Buffer.from('IDAT')),end=offset+4+bytes.readUInt32BE(offset-4);
 assert.ok(offset>0);
 bytes.fill(0,offset+4,end);
 bytes.writeUInt32BE(crc32(bytes.subarray(offset,end)),end);
 writeFileSync(png,bytes);
 const journal=join(prev,marker),lines=readFileSync(journal,'utf8').trim().split('\n').map(JSON.parse);
 lines[index+1].sha256=createHash('sha256').update(bytes).digest('hex');
 writeFileSync(journal,lines.map(r=>JSON.stringify(r)).join('\n')+'\n');
 renameSync(join(prev,file(15)),join(prev,'missing.png'));
 const result=run('repair',...clip,'--reuse',prev);
 // New screenshots at gaps 6 and 15, plus fresh controls at 0, 5, 7, 10, 14.
 assert.deepEqual(result.checkpoint,{reused:9,captured:7,controls:5});
 same('original','repair',16);
});

test('a fractional duration cannot expose the full shot as an unapproved preview',options,t=>{
 const {input,out,run,fail}=fixture(t);
 const page=readFileSync(input,'utf8').replace('duration:4,fps:10','duration:2.2,fps:25')
  .replace('const shape=',"if(t>=2.2)throw Error('out of range');const shape=");
 writeFileSync(input,page);
 fail(/proper subset/,'whole','--clip','0,2.2',...start);
 fail(/proper subset/,'almost','--clip','0,2.19');
 const job=out('job.json');
 writeFileSync(job,JSON.stringify({stage:'approved',approval:{message:'test fixture only',source:'сцена/index.html'}}));
 const full=run('full','--job',job,...start);
 assert.equal(full.count,55);assert.equal(full.duration,2.2);
 assert.ok(!existsSync(join(out('full'),'.pending.mp4')));
});

test('HTML reuse cannot supersede approval or fresh QA and refuses overlapping directories',options,async t=>{
 const {input,scene,css,out,run,fail,interrupt}=fixture(t);
 const job=out('job.json'),approved={stage:'approved',approval:{message:'synthetic test fixture',source:'сцена/index.html'}};
 const save=data=>writeFileSync(job,JSON.stringify(data));
 save(approved);const withJob=['--job',job];
 assert.equal(run('approved',...withJob,...start).count,40);
 const reuse=['--reuse',out('approved')];
 save({...approved,stage:'awaiting_storyboard_approval'});
 fail(/explicit user approval/,'revoked',...withJob,...reuse);
 fail(/approved project/,'no-job',...reuse);
 fail(/only with a clip/,'stills','--stills','0,1,0','--qa','yes',...reuse);
 fail(/outside the earlier render/,'approved/copy',...range,...reuse);
 fail(/outside the scene/,'сцена/output',...range,...start);
 fail(/same project/,'../other/output',...range,...start);
 assert.ok(!existsSync(join(scene,'output')));
 assert.ok(!existsSync(join(out('approved'),'copy')));
 save(approved);
 const log=await interrupt('changed',()=>save({...approved,stage:'intake'}),...withJob,...reuse);
 assert.match(log,/Job or approval changed/);assert.ok(!existsSync(join(out('changed'),'video.mp4')));
 const drift=await interrupt('drift',()=>appendFileSync(css,'body { color: red }'),...range,...start);
 assert.match(drift,/Scene assets changed/);assert.ok(!existsSync(join(out('drift'),'preview.mp4')));
 assert.ok(existsSync(input));
});
