import test from 'node:test';
import assert from 'node:assert/strict';
import {displayPlane, frameAt, rasterPlane, verifiedPng} from '../motion-design-library/display-plane.mjs';
import {createHash} from 'node:crypto';

const spec = {width:624,height:1012,corners:['tl','tr','br','bl'],center:'mid'};
const map = (u,v) => ({x:(30+780*u+15*v)/(1+.35*u+.12*v),y:(80+22*u+1250*v)/(1+.35*u+.12*v),depth:4,occluded:false});
const refs = {tl:map(0,0),tr:map(1,0),br:map(1,1),bl:map(0,1),mid:map(.5,.5)};
const sample = (data=refs, options=spec) => displayPlane((i,n)=>data[n],7,options);

test('CPU sampling preserves identity pixels and resolves a known perspective without history',()=>{
  const pt=(x,y)=>({x,y,depth:1,occluded:false});
  const opt={...spec,width:4,height:4};
  const input=Uint8ClampedArray.from({length:64},(_,i)=>i%4===3?255:i);
  const plane=sample({tl:pt(1,2),tr:pt(5,2),br:pt(5,6),bl:pt(1,6),mid:pt(3,4)},opt);
  const box=rasterPlane(plane,input);
  assert.deepEqual([box.left,box.top,box.width,box.height],[1,2,4,4]);
  assert.deepEqual(box.data,input);
  const tilted=sample({tl:pt(0,0),tr:pt(6,0),br:pt(4,4),bl:pt(0,4),mid:pt(2.4,2.4)},opt);
  const dest=rasterPlane(tilted,input);
  assert.equal(dest.data[(6*3+5)*4+3],0);
  assert.equal(dest.data[(6*2+2)*4],Math.round(20*(2.5/(1.5-2.5/8)-.5)));
  assert.deepEqual(rasterPlane(plane,input).data,input);
  assert.throws(()=>rasterPlane(plane,input,3),/Invalid/);
  input[3]=0;
  assert.throws(()=>rasterPlane(plane,input),/opaque/);
});

test('approved frame bytes bind the actual decode URL, including across substitutions',async()=>{
  const bytes=Buffer.from([137,80,78,71,13,10,26,10,3]);
  const hash=createHash('sha256').update(bytes).digest('hex');
  const b64=bytes.toString('base64');
  assert.equal(await verifiedPng(b64,hash),'data:image/png;base64,'+b64);
  bytes[8]=4;
  await assert.rejects(()=>verifiedPng(bytes.toString('base64'),hash),/hash mismatch/);
  await assert.rejects(()=>verifiedPng(b64,undefined),/Invalid/);
});

test('perspective projects every grid point, CSS columns and affine fallback',()=>{
  const result=sample();
  const m=result.transform.slice(9,-1).split(',').map(Number);
  for (let i=0;i<=10;i++) for(let j=0;j<=10;j++) {
    const u=i/10,v=j/10,x=u*624,y=v*1012,expected=map(u,v);
    const p=result.project(x,y), w=m[3]*x+m[7]*y+m[15];
    assert.ok(Math.hypot(expected.x-p.x,expected.y-p.y)<1e-8);
    assert.ok(Math.abs((m[0]*x+m[4]*y+m[12])/w-expected.x)<1e-8);
    assert.ok(Math.abs((m[1]*x+m[5]*y+m[13])/w-expected.y)<1e-8);
  }
  const pt=(x,y)=>({x,y,depth:1,occluded:false});
  assert.deepEqual(sample({tl:pt(0,0),tr:pt(624,0),br:pt(624,1012),bl:pt(0,1012),mid:pt(312,506)}).project(5,8),{x:5,y:8});
});
test('unverified visibility, cropping, flipped faces and wrong plane abort the frame',()=>{
  for (const tl of [null,{...refs.tl,occluded:null},{...refs.tl,occluded:true},{...refs.tl,depth:0},refs.tr,refs.br]) {
    assert.throws(()=>sample({...refs,tl}),/Display frame 7/);
  }
  assert.throws(()=>sample({...refs,mid:map(.51,.5)}),/center error/);
  assert.throws(()=>sample(refs,{...spec,corners:[...spec.corners].reverse()}),/mirrored/);
  assert.throws(()=>sample(refs,{...spec,width:0}),/invalid/);
});
test('5 fps footage cuts over masked frames independently of render fps or seek order',()=>{
  const at=t=>frameAt(t,5,[[8,16],[20,30]]);
  assert.deepEqual([0,1.799,1.8,3.999,1.8,0,4].map(at),[8,16,20,30,20,8,30]);
  assert.ok(Array.from({length:120},(_,i)=>at(i/30)).every(n=>n<=16||n>=20));
  for (const ranges of [[],[[0,2]],[[1.5,2]],[[5,4]],[[1,1],[3,2]]]) assert.throws(()=>frameAt(0,5,ranges));
});
