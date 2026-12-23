import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {build,read,take} from '../motion-design-library/worlds/world.mjs';
import {landscape,ground} from '../motion-design-library/worlds/landscape.mjs';
import {masonry} from '../motion-design-library/worlds/masonry.mjs';
import {botany} from '../motion-design-library/worlds/botany.mjs';
import {idol} from '../motion-design-library/worlds/idol.mjs';
import {lush} from '../motion-design-library/worlds/lush.mjs';
import {biomes} from '../motion-design-library/worlds/biomes.mjs';
import {exportLayer} from '../motion-design-library/worlds/glb.mjs';

const kits={...landscape,...masonry,...botany};
const home=[0,[12,21,30],[0,4,0],54];
const sample=()=>({
  version:1,seed:102,home,routes:{pan:[home,[4,[0,20,20],[0,2,0],45]]},
  materials:{ground:{color:[.17,.3,.2]},cliff:{color:[.4,.4,.35]}},
  terrain:{radius:32,step:2,bed:-3,level:0,shelf:6,center:0,halfWidth:4,bank:2,meander:.4,hills:[]},
  layers:[{id:'floor',kind:'valley',material:'ground'},
    {id:'peaks',kind:'ridges',count:5,distance:23,spread:3,height:21,material:'cliff'}]
});
function setup(t) {
  const parent=realpathSync(tmpdir()),dir=mkdtempSync(join(parent,'motionlab-world-'));
  t.after(()=>{
    assert.equal(dirname(realpathSync(dir)),parent);
    assert.equal(realpathSync(dir),dir);
    rmSync(dir,{recursive:true});
  });
  return (...p)=>join(dir,...p);
}
test('Worlds use independent streams, exact terrain, validated cache and new output paths',t=>{
  const p=setup(t),data=sample();
  const a=build(data,p('a'),kits,'rev');
  const b=build(data,p('b'),kits,'rev',p('a'));
  assert.deepEqual(b.reused,a.generated);
  for(const file of ['scene.json','parts/floor.mesh.json']) assert.deepEqual(readFileSync(p('a',file)),readFileSync(p('b',file)));
  assert.throws(()=>build(data,p('a'),kits,'rev'),/EEXIST/);
  data.terrain.hills.push([12,12,4,7]);
  const c=build(data,p('c'),kits,'rev',p('b'));
  assert.deepEqual(c.reused,['peaks']);
  assert.equal(ground(data.terrain,12,12),13);
  assert.equal(ground(data.terrain,13,12),11.25);
  assert.notDeepEqual(readFileSync(p('a','parts/floor.mesh.json')),readFileSync(p('c','parts/floor.mesh.json')));
  data.seed++;
  assert.equal(build(data,p('d'),kits,'rev',p('c')).reused.length,0);
  assert.notDeepEqual(read(p('d','scene.json')).nodes[1],read(p('c','scene.json')).nodes[1]);
  writeFileSync(p('d','parts/floor.mesh.json'),'{}');
  assert.throws(()=>build(data,p('e'),kits,'rev',p('d')),/Corrupt cached mesh/);
});
test('A take changes only camera tracks and rejects invalid keys',()=>{
  const move={target:'/tree',property:'rotation',keys:[]};
  const scene={nodes:[{id:'tree'}],animation:[move,{target:'$camera'}]};
  const shot=take(scene,sample().routes.pan);
  assert.equal(shot.nodes,scene.nodes);
  assert.deepEqual(shot.animation.filter(a=>a.target!=='$camera'),[move]);
  assert.equal(scene.animation.length,2);
  assert.throws(()=>take(scene,[home,home]),/Invalid camera/);
  assert.throws(()=>take(scene,[[0,[1,5,1],[1,0,1],45]]),/Invalid camera/);
});
test('A minimal second configuration opens in BARI without the shrine kit',
  {skip:!process.env.MOTIONLAB_TEST_BARI},t=>{
    const p=setup(t),data=sample();
    build(data,p('basic'),landscape,'rev');
    const result=JSON.parse(execFileSync(process.env.MOTIONLAB_TEST_BARI,
      ['validate',p('basic','scene.json'),'--json'],{encoding:'utf8',windowsHide:true}));
    assert.equal(result.mesh_count,6);
  });

test('Sculpture UVs, texture cache and portable mesh layer survive a rebuild',t=>{
  const p=setup(t),data=sample(),registry={idol:{generate:idol}};
  data.layers=[{id:'bust',kind:'idol',resolution:48,textureWidth:256,moss:.1,position:[2,1,0]}];
  data.materials=Object.fromEntries(['granite','shadow','slate','jade','crystal','aged','gilt','lichen']
    .map(k=>[k,{color:[.67,.55,.44]}]));
  data.materials.granite.texture='parts/bustStone.png';
  build(data,p('one'),registry,'rev');
  const face=read(p('one','parts/bustFace.mesh.json'));
  assert.equal(face.uv.length,face.vertices.length);
  assert.ok(face.uv.every(pair=>pair.every(n=>n>=0&&n<=1)));
  const texture=readFileSync(p('one','parts/bustStone.png'));
  assert.equal(texture.readUInt32BE(16),256);
  assert.equal(texture.readUInt32BE(20),128);
  assert.deepEqual(build(data,p('two'),registry,'rev',p('one')).reused,['bust']);
  build(data,p('three'),registry,'rev');
  for(const d of ['two','three']) assert.deepEqual(readFileSync(p(d,'parts/bustStone.png')),texture);
  const result=exportLayer(p('two'),'bust',p('model.glb'));
  const glb=readFileSync(p('model.glb')),len=glb.readUInt32LE(12);
  assert.equal(glb.toString('ascii',0,4),'glTF');
  assert.equal(glb.readUInt32LE(4),2);
  assert.equal(glb.readUInt32LE(8),glb.length);
  assert.equal(result.bytes,glb.length);
  const doc=JSON.parse(glb.subarray(20,20+len));
  assert.deepEqual(doc.nodes[doc.scenes[0].nodes[0]].translation,[2,1,0]);
  assert.equal(doc.meshes.length,Object.keys(read(p('one','scene.json')).meshes).length);
  const view=doc.bufferViews[doc.images[0].bufferView];
  const begin=28+len+view.byteOffset;
  assert.deepEqual(glb.subarray(begin,begin+view.byteLength),texture);
  assert.ok(doc.bufferViews.every(v=>v.byteOffset%4===0&&v.byteOffset+v.byteLength<=doc.buffers[0].byteLength));
  const geo=doc.meshes.find(m=>m.name==='bustFace').primitives[0];
  assert.equal(doc.accessors[geo.attributes.NORMAL].count,face.vertices.length);
  assert.equal(doc.accessors[geo.indices].count,face.triangles.length*3);
  const uv=doc.accessors[geo.attributes.TEXCOORD_0],offset=28+len+doc.bufferViews[uv.bufferView].byteOffset;
  assert.ok(Math.abs(glb.readFloatLE(offset+4)-(1-face.uv[0][1]))<1e-6);
  assert.throws(()=>exportLayer(p('two'),'bust',p('model.glb')),/EEXIST/);
  if(process.env.MOTIONLAB_TEST_BARI) execFileSync(process.env.MOTIONLAB_TEST_BARI,
    ['validate',p('two','scene.json'),'--json'],{windowsHide:true});
  writeFileSync(p('two','parts/bustStone.png'),'bad');
  assert.throws(()=>exportLayer(p('two'),'bust',p('bad.glb')),/Invalid layer data/);
  assert.throws(()=>build(data,p('four'),registry,'rev',p('two')),/Corrupt cached texture/);
});

test('World detail is portable, opt-in and verified on cache hits',t=>{
  const p=setup(t),data=sample(),registry={idol:{generate:idol}};
  data.layers=[{id:'idol',kind:'idol',resolution:44,nearResolution:60,nearDistance:9,textureWidth:256,position:[1,0,0]}];
  data.materials=Object.fromEntries(['granite','shadow','slate','jade','crystal','aged','gilt']
    .map(k=>[k,{color:[.67,.55,.44]}]));
  data.materials.granite.texture='parts/idolStone.png';
  data.environment={large_world:true};
  build(data,p('base'),registry,'rev');
  const detail='parts/idolFace.near.json';
  const face=read(p('base',detail)),base=read(p('base','parts/idolFace.mesh.json'));
  assert.ok(face.triangles.length>base.triangles.length);
  assert.equal(face.uv.length,face.vertices.length);
  assert.deepEqual(build(data,p('copy'),registry,'rev',p('base')).reused,['idol']);
  const scene=read(p('copy','scene.json'));
  assert.deepEqual(scene.nodes[0].children.find(n=>n.mesh==='idolFace').near_detail,{source:detail,distance:9});
  assert.ok(!Object.values(scene.meshes).includes(detail));
  assert.deepEqual(readFileSync(p('base',detail)),readFileSync(p('copy',detail)));
  if(process.env.MOTIONLAB_TEST_BARI) {
    for(const d of ['base','copy']) {
      const info=JSON.parse(execFileSync(process.env.MOTIONLAB_TEST_BARI,
        ['inspect',p(d,'scene.json'),'--json'],{encoding:'utf8',windowsHide:true}));
      assert.equal(info.large_world.detail_instances,1);
      assert.equal(info.large_world.triangle_upper_bound-info.triangle_count,face.triangles.length-base.triangles.length);
    }
  }
  data.environment.large_world=false;
  assert.throws(()=>build(data,p('small'),registry,'rev',p('base')),/requires large_world/);
  data.environment.large_world=true;
  writeFileSync(p('copy',detail),'{}');
  assert.throws(()=>build(data,p('corrupt'),registry,'rev',p('copy')),/Corrupt cached detail/);
});

test('Mountain and water kits limit mesh size and preserve repeated builds',t=>{
  const p=setup(t),data=sample();
  data.layers=[{id:'cliffs',kind:'needles',segments:16,rows:16,count:3,distance:4,spread:2,
    height:6,variants:2,material:'cliff'},{id:'falls',kind:'streams',material:'foam',sites:[[3,8,1,2,3,1]],count:6}];
  build(data,p('a'),lush,'rev');
  build(data,p('b'),lush,'rev');
  for(const file of ['cliffsPeak0','fallsFlow0']) {
    const name='parts/'+file+'.mesh.json';
    assert.deepEqual(readFileSync(p('a',name)),readFileSync(p('b',name)));
  }
  assert.equal(read(p('a','parts/fallsFlow0.mesh.json')).triangles.length,6*64);
  data.layers[1].count=1000000;
  assert.throws(()=>build(data,p('over'),lush,'rev'),/streams.count/);
  data.layers[0].variants=.5;
  assert.throws(()=>build(data,p('invalid'),lush,'rev'),/peak.variants/);
});

test('Nature layers preserve flow UVs, foliage topology and independent cache keys',t=>{
  const p=setup(t),data=sample();
  data.materials.foam={color:[.1,.3,.5],pattern:{kind:'whitewater',strength:1}};
  data.materials.cliff.pattern={kind:'limestone',strength:.84};
  data.materials.blade={color:[.1,.48,.07],pattern:{kind:'leaf_blade',strength:.95}};
  data.layers=[
    {id:'brook',kind:'torrents',material:'foam',lace:'foam',sites:[[1,6,2,2,5,4,1,1]],
      rotation:[0,45,0],jets:[[0,.43,.26,1.1]]},
    {id:'ridge',kind:'massifs',material:'cliff',colors:['ground'],sites:[[0,0,-8,4,12,4,.8]]},
    {id:'bank',kind:'outcrops',colors:['cliff'],sites:[[1,2,0,5,4,1,5]]},
    {id:'grove',kind:'canopies',material:'ground',colors:['blade'],sites:[[-3,1,1,2,5,2]],clusters:10,leaves:8},
    ...['rosette','hanging','sprig','fern','heliconia'].map(form=>({
      id:form,kind:'understory',form,colors:['blade'],sites:[[2,1,2,1,1,1,2]]}))
  ];
  build(data,p('a'),biomes,'rev');
  const scene=read(p('a','scene.json'));
  assert.equal(scene.particles.length,5);
  assert.ok(scene.particles.every(p=>p.node==='/brook'));
  for(const [id,file] of Object.entries(scene.meshes)){
    const {vertices,triangles,uv}=read(p('a',file));
    assert.ok(triangles.length&&triangles.flat().every(i=>Number.isInteger(i)&&i>=0&&i<vertices.length),id);
    assert.ok(vertices.flat().every(Number.isFinite));
    if(uv)assert.equal(uv.length,vertices.length);
    if(id.includes('Leaf'))assert.ok(uv.flat().every(n=>n>=0&&n<=1));
  }
  const drop=read(p('a',scene.meshes.brookDrop0));
  assert.ok(drop.uv[0][1]<0&&drop.uv.at(-1)[1]>1);
  for(let i=1;i<drop.uv.length;i++){
    const [u,time]=drop.uv[i],prev=drop.uv[i-1];
    if(u===prev[0])assert.ok(time>prev[1]);
    else assert.ok(u>prev[0]);
  }
  data.layers[0].speed=2;
  const {generated}=build(data,p('b'),biomes,'rev',p('a'));
  assert.deepEqual(generated,['brook']);
  const fast=read(p('b',scene.meshes.brookDrop0));
  assert.deepEqual(fast.vertices,drop.vertices);
  assert.ok(Math.abs(fast.uv.at(-1)[1]*2-drop.uv.at(-1)[1])<.0002);
  data.layers[0].jets[0][0]=4;
  assert.throws(()=>build(data,p('noStream'),biomes,'rev'),/torrent.jets/);
  data.layers[0].jets=[];
  data.layers[0].sites[0][6]=5;
  assert.throws(()=>build(data,p('bad'),biomes,'rev'),/torrent.lip/);
  if(process.env.MOTIONLAB_TEST_BARI){
    const result=JSON.parse(execFileSync(process.env.MOTIONLAB_TEST_BARI,
      ['validate',p('a','scene.json'),'--json'],{encoding:'utf8',windowsHide:true}));
    assert.equal(result.particle_emitter_count,5);
  }
});
