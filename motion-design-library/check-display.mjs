// Closed-loop check for a light display surrounded by a dark, opaque bezel.
// Uses the decoded signal, not the CSS transform used by the compositor.
import {spawn, spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// A raw byte count cannot detect a differently shaped or retimed picture.
export function checkTimeline(probe, {width,height,fps}, count) {
  const video = probe.streams?.[0];
  if (video?.width !== width || video?.height !== height || probe.frames?.length !== count)
    throw Error('Unexpected picture dimensions or frame count');
  const fraction = value => {
    if (!/^[1-9]\d*\/[1-9]\d*$/.test(value)) throw Error('Invalid video clock');
    return value.split('/').map(BigInt);
  };
  const [num,den] = fraction(video.time_base);
  const [rate,base] = fraction(video.avg_frame_rate);
  // MotionLab's PNG -> MP4 export may leave the square-pixel default implicit.
  if ((video.sample_aspect_ratio !== undefined && video.sample_aspect_ratio !== '1:1') ||
      video.side_data_list?.some(entry => entry.rotation))
    throw Error('Unexpected pixel aspect ratio or display rotation');
  if (rate !== BigInt(fps)*base) throw Error('Frame rate differs from plate');
  const ticks = num*BigInt(fps);
  if (!Number.isSafeInteger(video.duration_ts) || BigInt(video.duration_ts)*ticks !== BigInt(count)*den)
    throw Error('Unexpected stream duration');
  for (const [i, frame] of probe.frames.entries()) {
    const pts = frame.best_effort_timestamp;
    if (!Number.isSafeInteger(pts) || BigInt(pts)*ticks !== BigInt(i)*den)
      throw Error('Unexpected presentation time at frame '+i);
    if (!Number.isSafeInteger(frame.duration) || BigInt(frame.duration)*ticks !== den)
      throw Error('Unexpected duration at frame '+i);
  }
}

export function measureEdges(gray, width, height, points, threshold = 150) {
  const corners=['tl','tr','br','bl'].map(name=>points[name]);
  if (gray.length!==width*height || !corners.every(p=>p?.in_frame && p.occluded===false &&
      p.x>=8 && p.x<width-8 && p.y>=8 && p.y<height-8))
    throw Error('Invalid plate, unchecked corners or insufficient edge margin');
  const errors=[];
  for (let side=0; side<4; side++) {
    const a=corners[side], b=corners[(side+1)%4], horizontal=side%2===0;
    const [u,v]=horizontal?['x','y']:['y','x'];
    const slope=(b[v]-a[v])/(b[u]-a[u]);
    if (!(Math.abs(slope)<1)) throw Error('This gauge requires an upright display');
    const sign=(side===0||side===3)?1:-1;
    for(const t of [.25,.5,.75]) {
      const along=Math.floor(a[u]+t*(b[u]-a[u]));
      const predicted=a[v]+(along+.5-a[u])*slope;
      const value=at=>horizontal?gray[at*width+along]:gray[along*width+at];
      const transitions=[];
      for(let at=Math.floor(predicted)-6; at<=Math.floor(predicted)+6; at++) {
        const before=value(at-1), after=value(at);
        if ((before-threshold)*sign<0 && (after-threshold)*sign>=0) transitions.push(at);
      }
      if (transitions.length!==1) throw Error('Missing or ambiguous edge on side '+side+' at '+t);
      errors.push(Math.abs(transitions[0]-predicted));
    }
  }
  return errors;
}

async function main() {
  const [plate,video,requested]=process.argv.slice(2);
  const count=Number(requested);
  if (!Number.isSafeInteger(count)||count<1||count>3600||!plate||!video)
    throw Error('Usage: node check-display.mjs <plate-dir> <local-video> <expected-frame-count>');
  const anchors=JSON.parse(readFileSync(join(plate,'anchors.json'),'utf8'));
  const {width,height,fps,frames,start}=anchors;
  if (![width,height,fps].every(n=>Number.isSafeInteger(n)&&n>0&&n<=4096) ||
      start!==0 || !frames?.length || frames.length!==anchors.count || frames.length>count)
    throw Error('Expected a zero-based shot followed by a hold');
  const probe=spawnSync(process.env.MOTIONLAB_FFPROBE||'ffprobe',[
    '-v','error','-protocol_whitelist','file,pipe','-select_streams','v:0',
    '-show_entries','stream=width,height,avg_frame_rate,time_base,duration_ts,sample_aspect_ratio:stream_side_data=rotation:frame=best_effort_timestamp,duration',
    '-read_intervals','%+#'+(count+1),'-of','json',resolve(video)
  ],{windowsHide:true,encoding:'utf8',timeout:120000,maxBuffer:2*1024*1024});
  if(probe.error || probe.status!==0 || probe.stderr.trim())
    throw Error(probe.error?.message || probe.stderr || 'Cannot probe local video');
  checkTimeline(JSON.parse(probe.stdout),anchors,count);
  const frameBytes=width*height, gray=Buffer.alloc(frameBytes);
  const decoder=spawn(process.env.MOTIONLAB_FFMPEG||'ffmpeg',[
    '-v','error','-xerror','-nostdin','-protocol_whitelist','file,pipe','-i',resolve(video),
    '-map','0:v:0','-fps_mode','passthrough','-frames:v',String(count+1),'-pix_fmt','gray','-f','rawvideo','pipe:1'
  ],{windowsHide:true,stdio:['ignore','pipe','inherit']});
  const ended=new Promise(yes=>{decoder.once('error',()=>yes(-1));decoder.once('close',yes);});
  let offset=0,index=0,max=0,sum=0,samples=0;
  try{
    for await(const chunk of decoder.stdout){
      let source=0;
      while(source<chunk.length){
        const take=Math.min(frameBytes-offset,chunk.length-source);
        chunk.copy(gray,offset,source,source+take);source+=take;offset+=take;
        if(offset!==frameBytes)continue;
        const plateIndex=Math.min(index,frames.length-1), frame=frames[plateIndex];
        if (frame.index!==plateIndex || frame.time!==plateIndex/fps) throw Error('Invalid plate time');
        for(const error of measureEdges(gray,width,height,frame.points)){
          max=Math.max(max,error);sum+=error;samples++;
          if(error>1.5)throw Error('Edge drift '+error+' px');
        }
        index++;offset=0;
      }
    }
    if(await ended!==0||offset||index!==count) throw Error('Incomplete or unexpected video length');
    console.log(JSON.stringify({checkedFrames:index,samples,maxErrorPx:max,meanErrorPx:sum/samples}));
  }catch(err){
    decoder.kill();throw Error('Frame '+index+': '+err.message);
  }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await main();
