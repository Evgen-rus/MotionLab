import test from 'node:test';
import assert from 'node:assert/strict';
import {checkTimeline,measureEdges} from '../motion-design-library/check-display.mjs';

test('decoded plate requires matching dimensions, presentation timestamps and rate',()=>{
  const plate={width:1080,height:1920,fps:30};
  const stream={width:1080,height:1920,time_base:'1/15360',avg_frame_rate:'60/2',duration_ts:1536};
  const run=(patch={},times=[0,512,1024],last=512)=>checkTimeline({
    streams:[{...stream,...patch}],frames:times.map((best_effort_timestamp,i)=>({best_effort_timestamp,duration:i===2?last:512}))
  },plate,3);
  run();
  run({sample_aspect_ratio:'1:1'});
  assert.throws(()=>run({sample_aspect_ratio:'2:1'}),/aspect/);
  assert.throws(()=>run({side_data_list:[{rotation:90}]}),/rotation/);
  assert.throws(()=>run({duration_ts:2048}),/duration/);
  assert.throws(()=>run({},undefined,1024),/duration at frame 2/);
  assert.throws(()=>run({width:1920,height:1080}),/dimensions/);
  assert.throws(()=>run({avg_frame_rate:'24/1'}),/rate/);
  assert.throws(()=>run({time_base:'1/0'}),/clock/);
  assert.throws(()=>run({},[0,512]),/count/);
  assert.throws(()=>run({},[0,512,512]),/time/);
  assert.throws(()=>run({},[1,513,1025]),/time/);
});

test('decoded edge gauge finds displaced, missing and ambiguous edges',()=>{
  const p=(x,y)=>({x,y,in_frame:true,occluded:false});
  const points={tl:p(10,10),tr:p(50,10),br:p(50,70),bl:p(10,70)};
  const frame=Buffer.alloc(60*80);
  for(let y=10;y<70;y++)frame.fill(234,60*y+10,60*y+50);
  assert.deepEqual(measureEdges(frame,60,80,points),Array(12).fill(0));
  assert.equal(Math.max(...measureEdges(frame,60,80,{...points,tl:p(12,10),bl:p(12,70)})),2);
  frame[6*60+20]=255;
  assert.throws(()=>measureEdges(frame,60,80,points),/ambiguous/);
  frame.fill(0);
  assert.throws(()=>measureEdges(frame,60,80,points),/Missing/);
});
