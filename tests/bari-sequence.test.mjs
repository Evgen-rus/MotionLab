import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {packAnchors,planRanges,renderSequence} from '../motion-design-library/bari-sequence.mjs';

const engine=process.env.MOTIONLAB_TEST_BARI;
const options={fps:24,threads:2,start:12,count:5,chunk:2,width:240,height:144};
const native={skip:!engine&&'Set MOTIONLAB_TEST_BARI to a trusted local BARI executable'};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=path=>JSON.parse(readFileSync(path,'utf8'));

test('ranges use absolute indices, a short tail and explicit BARI bounds',()=>{
  assert.deepEqual(planRanges(options).ranges,[{start:12,count:2},{start:14,count:2},{start:16,count:1}]);
  assert.equal(planRanges({...options,start:999999}).ranges[1].start,1000001);
  for(const invalid of [{chunk:0},{count:4097},{fps:0},{fps:241},{preset:'fast'},{count:4.1},
    {threads:65},{start:2400000000,fps:240},{width:4096,height:4096},{occlusion:'yes'},{unknown:1}]) {
    assert.throws(()=>planRanges({...options,...invalid}));
  }
});

test('sequence pacing is optional and does not change cache identity',()=>{
  const plan=planRanges(options);
  assert.equal(plan.pauseMs,0);
  assert.equal(plan.lowPriority,false);
  const paced=planRanges({...options,'low-priority':'yes','pause-ms':'60000'});
  assert.equal(paced.pauseMs,60000);
  assert.equal(paced.lowPriority,true);
  assert.deepEqual(paced.settings,plan.settings);
  assert.deepEqual(paced.ranges,plan.ranges);
  for(const value of [-1,60001,0.5,'later']){
    assert.throws(()=>planRanges({...options,'pause-ms':value}),/pause-ms|Invalid number/);
  }
  assert.throws(()=>planRanges({...options,'low-priority':'maybe'}),/low-priority/);
});

test('reject network and device inputs before any engine call',()=>{
  for(const name of ['engine','scene','anchors','out','reuse']) {
    for(const value of ['//example.invalid/share/scene3d.exe','\\\\?\\C:\\device','C:driveRelative']) {
      assert.throws(()=>renderSequence({...options,scene:'unused',out:'unused',engine:resolve('unused'),[name]:value}),
        /Only local paths/);
    }
  }
});

function scratch(t) {
  const projects=resolve('projects');
  mkdirSync(projects,{recursive:true});
  assert.equal(realpathSync(projects),projects);
  const root=mkdtempSync(join(projects,'bari-restart-'));
  t.after(()=>{
    assert.equal(dirname(realpathSync(root)),projects);
    assert.equal(realpathSync(root),root);
    rmSync(root,{recursive:true,force:true});
  });
  const path=name=>join(root,name);
  const run={...options,engine,scene:resolve('motion-design-library/demos/bari-anchors.scene.json'),
    anchors:resolve('motion-design-library/demos/bari-anchors.points.json')};
  return {run,path};
}

test('offline anchor pack verifies frame bytes, contains no paths to sources and never overwrites',native,async t=>{
  const {run,path}=scratch(t);
  const out=path('frames');
  renderSequence({...run,out});
  assert.throws(()=>packAnchors(resolve('.')), /under projects/);
  const packed=packAnchors(out);
  assert.equal(packed.count,run.count);
  assert.equal(packAnchors(out,true).checked,true);
  const {manifest,sidecar}=await import(pathToFileURL(packed.path));
  assert.equal(Object.hasOwn(manifest,'source_files'),false);
  assert.deepEqual(sidecar,read(join(out,'anchors.json')));
  assert.equal(manifest.frames[0].index,12);
  assert.throws(()=>packAnchors(out),/EEXIST/);
  writeFileSync(packed.path,'stale');
  assert.throws(()=>packAnchors(out,true),/Stale projection/);
  writeFileSync(join(out,'frame_000012.png'),'truncated');
  assert.throws(()=>packAnchors(out,true),/PNG changed/);
});

test('process exit leaves a reusable range, no complete manifest, and no mutable link to the next take',native,t=>{
  const {run,path}=scratch(t);
  const partial=path('stopped');
  const result=spawnSync(process.execPath,['--input-type=module','-e',
    "import {renderSequence} from './motion-design-library/bari-sequence.mjs';renderSequence(JSON.parse(process.argv[1]),()=>process.exit(73))",
    JSON.stringify({...run,out:partial})],{windowsHide:true,encoding:'utf8',timeout:60000});
  assert.equal(result.status,73,result.stderr);
  assert.equal(existsSync(join(partial,'manifest.json')),false);
  assert.ok(existsSync(join(partial,'.parts','000012','checkpoint.json')));
  const resumed=path('resumed');
  const r=renderSequence({...run,out:resumed,reuse:partial,
    'low-priority':process.platform==='win32'?'yes':'no','pause-ms':1});
  assert.deepEqual([r.reused,r.rendered],[2,3]);
  const expected=read(join(resumed,'manifest.json')).frames.map(f=>f.sha256);
  const first='frame_000012.png';
  writeFileSync(join(partial,'.parts','000012',first),'truncated');
  assert.equal(sha(readFileSync(join(resumed,first))),expected[0]);
  writeFileSync(join(resumed,'.parts','000014','frame_000015.png'),'truncated');
  const repaired=path('repaired');
  const fixed=renderSequence({...run,out:repaired,reuse:resumed});
  assert.deepEqual([fixed.reused,fixed.rendered],[3,2]);
  assert.deepEqual(read(join(repaired,'manifest.json')).frames.map(f=>f.sha256),expected);
  assert.equal(readFileSync(join(resumed,'.parts','000014','frame_000015.png'),'utf8'),'truncated');
  assert.throws(()=>renderSequence({...run,out:repaired}),/EEXIST/);
  assert.throws(()=>renderSequence({...run,out:join(repaired,'nested'),reuse:repaired}),/outside/);
});

test('anchor completeness, occlusion mode and output collisions are checked independently',native,t=>{
  const {run,path}=scratch(t);
  const base={...run,count:2};
  const original=path('original'),part=join(original,'.parts','000012');
  renderSequence({...base,out:original});
  const file=join(part,'anchors.json'), proof=join(part,'checkpoint.json');
  const data=read(file);
  data.frames[0].points={};
  writeFileSync(file,JSON.stringify(data));
  writeFileSync(proof,JSON.stringify({...read(proof),anchors:sha(readFileSync(file))}));
  const repaired=path('repaired');
  assert.equal(renderSequence({...base,out:repaired,reuse:original}).rendered,2);
  const different=path('no-occlusion');
  assert.equal(renderSequence({...base,out:different,reuse:repaired,occlusion:'no'}).rendered,2);
  assert.equal(read(join(different,'anchors.json')).frames[0].points.sensor.occluded,null);
  const collide=path('collision'), final=join(collide,'manifest.json');
  assert.throws(()=>renderSequence({...base,out:collide,reuse:repaired},()=>{
    writeFileSync(final,'prior',{flag:'wx'});
  }));
  assert.equal(readFileSync(final,'utf8'),'prior');
});

test('source edits during a render invalidate publication, even with a large seed and no anchors',native,t=>{
  const {run,path}=scratch(t);
  const scene=path('input.json'),out=path('changed');
  const json=readFileSync(run.scene,'utf8').replace('"seed": 20','"seed": 18446744073709551615');
  writeFileSync(scene,json);
  const config={...run,scene,anchors:undefined,count:1};
  assert.throws(()=>renderSequence({...config,out},()=>writeFileSync(scene,json+'\n')),/Inputs changed/);
  assert.equal(existsSync(join(out,'manifest.json')),false);
  const next=path('next');
  assert.equal(renderSequence({...config,out:next,reuse:out}).rendered,1);
  assert.ok(!existsSync(join(next,'anchors.json')));
  assert.match(readFileSync(join(next,'manifest.json'),'utf8'),/"seed":\s*18446744073709551615/);
});

test('a header-only PNG is rejected even with internally consistent byte counts and digests',native,t=>{
  const {run,path}=scratch(t);
  const base={...run,count:2,start:999999,anchors:undefined};
  const out=path('range-50%'),part=join(out,'.parts','999999');
  renderSequence({...base,out});
  const png=join(part,'frame_1000000.png');
  const manifest=join(part,'manifest.json'), seal=join(part,'checkpoint.json');
  const original=readFileSync(png);
  const broken=original.subarray(0,33);
  writeFileSync(png,broken);
  const m=read(manifest);
  Object.assign(m.frames[1],{sha256:sha(broken),bytes:broken.length});
  writeFileSync(manifest,JSON.stringify(m));
  writeFileSync(seal,JSON.stringify({...read(seal),manifest:sha(readFileSync(manifest))}));
  const restored=path('complete');
  const result=renderSequence({...base,reuse:out,out:restored});
  assert.equal(result.rendered,2);
  assert.match(result.misses[0].reason,/Incomplete PNG decode/);
  assert.deepEqual(readFileSync(join(restored,'frame_1000000.png')),original);
});

test('absolute BARI indices survive FFmpeg signed image2 limits',native,t=>{
  const {run,path}=scratch(t);
  const base={...run,fps:240,start:2147483647,count:2};
  const out=path('upper');
  renderSequence({...base,out});
  const checked=path('second');
  assert.equal(renderSequence({...base,out:checked,reuse:out}).reused,2);
  assert.deepEqual(read(join(checked,'manifest.json')).frames.map(f=>f.path),
    ['frame_2147483647.png','frame_2147483648.png']);
});
