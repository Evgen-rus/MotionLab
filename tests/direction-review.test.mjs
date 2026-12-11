import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync,existsSync,rmSync,realpathSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,basename} from 'node:path';
import {test} from 'node:test';
import {reviewStatus,verifyDirectedExport} from '../.agents/skills/motionlab/scripts/review.mjs';

const tool=name=>resolve('.agents/skills/motionlab/scripts/'+name+'.mjs');
function fixture(t){
  const parent=realpathSync(tmpdir()),work=mkdtempSync(join(parent,'ml-review-'));
  const root=join(work,'projects','Ролик'),scene=join(root,'shot'),source=join(scene,'index.html');
  mkdirSync(scene,{recursive:true});
  t.after(()=>{
    assert.equal(realpathSync(work),work);
    assert.equal(dirname(work),parent);
    assert.ok(basename(work).startsWith('ml-review-'));
    rmSync(work,{recursive:true,force:true});
  });
  writeFileSync(source,'<!doctype html><style>body{background:teal}</style><script>window.__video={size:[160,96],fps:10,duration:1,seek(t){document.body.style.background="rgb("+Math.round(t*210)+",80,100)"}}</script>');
  for(const file of ['still.png','clip.mp4','shot/color.css','look.png','sound.wav'])writeFileSync(join(root,file),'fixture '+file);
  const job={revision:1,stage:'approved',brief:{goal:'Show a change',audience:'New viewers',durationSeconds:1,
    resolution:[160,96],fps:10,format:'5:3',font:'Manrope'},direction:{version:1,accepted:{},
    story:{summary:'Arrival',beats:[{start:0,action:'Before'},{start:0.4,action:'After'}],review:'Check final hold'},
    look:{summary:'Blue studio',files:['look.png']},
    cut:{summary:'Cut on motion',review:'No jump',scene:'shot/index.html',files:['still.png','clip.mp4'],mix:null,inputs:['shot/color.css']}}};
  const path=join(root,'job.json');
  const status=()=>reviewStatus(job,root);
  function accept(step){
    const actual=status();
    assert.equal(actual.step,step);
    const data={message:'Fixture only',stamp:actual.stamp};
    if(step==='cut')job.approval={...data,source:job.direction.cut.scene};
    else job.direction.accepted[step]=data;
  }
  const save=()=>writeFileSync(path,JSON.stringify(job));
  return {work,root,source,path,job,accept,save,status};
}

test('story, style and cut are independent decisions with downstream invalidation',t=>{
  const {root,job,accept,status}=fixture(t);
  assert.equal(status().state,'awaiting');
  accept('story');accept('look');accept('cut');assert.equal(status().ready,true);
  job.brief.audio='New sound';
  assert.equal(status().step,'cut');assert.deepEqual(status().changed,['brief']);
  delete job.brief.audio;
  writeFileSync(join(root,'shot/color.css'),'changed');
  assert.deepEqual(status().changed,['inputs']);
  writeFileSync(join(root,'look.png'),'new style');
  assert.equal(status().step,'look');accept('look');
  assert.ok(status().changed.includes('previous'));
  job.direction.story.beats[1].action='Different ending';
  assert.equal(status().step,'story');assert.deepEqual(status().changed,['beats']);
  accept('story');assert.equal(status().step,'look');
});

test('a cut binds the soundtrack, runtime and reviewed assets, disallowing path escapes',t=>{
  const {root,path,job,accept,source,status}=fixture(t);
  job.direction.cut.mix='sound.wav';
  accept('story');accept('look');accept('cut');
  const verify=(audio,info)=>verifyDirectedExport(job,path,source,audio,info);
  verify(join(root,'sound.wav'),{fps:10,size:[160,96],duration:1});
  assert.throws(()=>verify(null),/soundtrack/);
  assert.throws(()=>verify(join(root,'sound.wav'),{fps:30}),/settings/);
  writeFileSync(join(root,'sound.wav'),'replaced');assert.deepEqual(status().changed,['inputs']);
  for(const invalid of ['../outside.png','/x.png','D:/a.png','//host/share.png','a\\b.png']){
    job.direction.look.files=[invalid];assert.throws(status,/path/);
  }
});

test('pending project permits a storyboard preview but no full export, even without --job', {timeout:60000},t=>{
  const {work,root,source,path,job,accept,save}=fixture(t);
  const render=(name,...extra)=>spawnSync(process.execPath,[tool('render'),'--in',source,'--out',join(root,name),...extra],
    {cwd:work,encoding:'utf8',windowsHide:true,timeout:25000});
  job.approval={message:'Previous storyboard',source:'shot/index.html'};
  save();
  const before=readFileSync(path);
  const report=spawnSync(process.execPath,[tool('review'),'--job',path],{cwd:work,encoding:'utf8',windowsHide:true});
  assert.equal(JSON.parse(report.stdout).step,'story');
  assert.deepEqual(readFileSync(path),before);
  assert.match(render('missing').stderr,/directed project/);
  assert.match(render('pending','--job',path).stderr,/Review required: story/);
  assert.ok(!existsSync(join(root,'pending')));
  const preview=render('preview','--stills','0.4');
  assert.equal(preview.status,0,preview.stderr);
  accept('story');accept('look');accept('cut');save();
  const approved=render('movie','--job',path);
  assert.equal(approved.status,0,approved.stderr);
  assert.ok(existsSync(join(root,'movie','video.mp4')));
  writeFileSync(join(root,'clip.mp4'),'changed');
  assert.match(render('stale','--job',path).stderr,/Review required: cut changed materials/);
  assert.ok(!existsSync(join(root,'stale')));
});
