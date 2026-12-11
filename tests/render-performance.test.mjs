import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {reviewStatus} from '../.agents/skills/motionlab/scripts/review.mjs';

const tool=resolve('.agents/skills/motionlab/scripts/render.mjs');
const json=file=>JSON.parse(readFileSync(file,'utf8'));
function setup(t,w=1080,h=1920){
 const parent=realpathSync(tmpdir()),cwd=mkdtempSync(join(parent,'ml-capture-'));
 t.after(()=>{
  assert.equal(realpathSync(cwd),cwd);
  assert.equal(dirname(cwd),parent);
  rmSync(cwd,{recursive:true,force:true});
 });
 const root=join(cwd,'projects','Тест'),scene=join(root,'scene'),src=join(scene,'index.html');
 mkdirSync(scene,{recursive:true});
 writeFileSync(src,`<!doctype html><style>body{margin:0;background:#362}div{position:absolute;
  height:50%;width:24%;background:#fab;opacity:.7}svg{position:absolute;bottom:0}</style>
  <body><div></div><svg width="60" height="60"><circle r="24" cx="30" cy="30"/></svg>
  <script>window.__video={size:[${w},${h}],duration:1,fps:5,seek(t){
    if(innerWidth!==${w}||innerHeight!==${h})throw Error('layout changed');
    document.querySelector('div').style.left=Math.round(t*100)+'px';
  }}</script>`);
 const out=name=>join(root,name);
 function invoke(name,...args){
  return spawnSync(process.execPath,[tool,'--in',src,'--out',out(name),...args],
   {cwd,windowsHide:true,encoding:'utf8',timeout:65000});
 }
 function run(name,...args){
  const r=invoke(name,...args);
  assert.equal(r.status,0,r.error?.message||r.stderr||r.stdout);
  return out(name);
 }
 return {root,out,run,invoke};
}
function decoded(file){
 const r=spawnSync('ffmpeg',['-v','error','-nostdin','-i',file,'-pix_fmt','rgb24','-f','hash','-hash','sha256','-'],
  {windowsHide:true,encoding:'utf8',timeout:15000});
 assert.equal(r.status,0,r.stderr);
 return r.stdout.trim();
}

test('fast capture preserves RGB including SVG, compositing and reverse seeking',t=>{
 const {run,invoke}=setup(t);
 const a=run('reference','--stills','0.2,0.8,0.2','--capture','standard');
 const b=run('fast','--stills','0.2,0.8,0.2','--capture','fast');
 const hashes=['0001','0002','0003'].map(n=>decoded(join(a,n+'.png')));
 assert.deepEqual(hashes,['0001','0002','0003'].map(n=>decoded(join(b,n+'.png'))));
 assert.equal(hashes[0],hashes[2]);assert.notEqual(hashes[0],hashes[1]);
 assert.match(invoke('unknown','--capture','lossy').stderr,/--capture standard/);
});

test('automatic draft keeps the authored viewport, clock and a separate pixel cache',t=>{
 const {run,invoke}=setup(t,1082,1920);
 const clip=['--clip','0,0.8','--cache','yes'];
 const draft=run('draft',...clip,'--draft','auto');
 const p=json(join(draft,'preview.json'));
 assert.deepEqual(p.layout,[1082,1920]);assert.deepEqual(p.size,[542,960]);
 assert.equal(p.frames,4);assert.equal(p.fps,5);assert.equal(p.draft,true);
 assert.equal(p.output,join(draft,'draft.mp4'));
 assert.equal(readFileSync(join(draft,'0001.png')).readUInt32BE(16),541);
 const again=run('draft2',...clip,'--draft','auto','--reuse',draft);
 assert.ok(json(join(again,'frames.json')).checkpoint.reused>0);
 const full=run('full',...clip,'--reuse',draft);
 const frames=json(join(full,'frames.json'));
 assert.equal(frames.checkpoint.reused,0);assert.equal(frames.width,1082);
 assert.ok(frames.timingMs.total>=frames.timingMs.frames);
 assert.match(invoke('qa','--stills','0','--qa','yes','--draft','auto').stderr,/visual QA/);
});

test('replay verifies completed directed work, retaining original approval and delivery',t=>{
 const {root,out,run,invoke}=setup(t,160,96),file=out('job.json');
 const job={revision:1,stage:'approved',brief:{goal:'A',audience:'B',durationSeconds:1,
  resolution:[160,96],fps:5,format:'5:3',font:'Arial'},direction:{version:1,accepted:{},
  story:{summary:'Move',beats:[{start:0,action:'Before'},{start:0.4,action:'After'}],review:'Hold'},
  look:{summary:'Light',files:['look.png']},
  cut:{summary:'Move',review:'Hold',scene:'scene/index.html',files:['pose.png','clip.mp4'],mix:null,inputs:['scene/colors.css']}}};
 for(const f of ['look.png','pose.png','clip.mp4','scene/colors.css'])writeFileSync(out(f),'fixture '+f);
 for(const step of ['story','look','cut']){
  const status=reviewStatus(job,root);
  assert.equal(status.step,step);
  const proof={message:'Approved test fixture',stamp:status.stamp};
  if(step==='cut')job.approval={...proof,source:job.direction.cut.scene};
  else job.direction.accepted[step]=proof;
 }
 const save=()=>writeFileSync(file,JSON.stringify(job));
 save();
 const delivery=join(run('original','--job',file),'video.mp4');
 const sha256=createHash('sha256').update(readFileSync(delivery)).digest('hex');
 job.stage='delivered';
 job.deliverables={video:'original/video.mp4',source:'scene/index.html',sha256};
 save();
 const args=['--job',file,'--replay','yes','--cache','yes'];
 assert.match(invoke('implicit','--job',file).stderr,/explicit user approval/);
 assert.match(invoke('unsealed',...args).stderr,/entire scene tree/);
 job.deliverables.sceneSha256=json(out('original/render.json')).sceneSha256;
 save();
 const clip=run('preview','--clip','0,0.8','--cache','yes');
 const dir=run('repeat',...args,'--reuse',clip);
 assert.ok(json(join(dir,'frames.json')).checkpoint.reused>0);
 assert.equal(decoded(join(dir,'replay.mp4')),decoded(delivery));
 assert.deepEqual(json(file),job);
 writeFileSync(out('scene/unlisted.png'),'unexpected');
 assert.match(invoke('assets',...args,'--scene-hash','0'.repeat(64)).stderr,/entire scene tree/);
 writeFileSync(out('pose.png'),'changed');
 assert.match(invoke('changed',...args).stderr,/Review required/);
 assert.ok(!existsSync(out('changed')));
 writeFileSync(delivery,'broken');
 assert.match(invoke('corrupt',...args).stderr,/Delivered movie changed/);
});
