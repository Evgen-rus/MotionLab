// Time-based seek -> screenshot -> ffmpeg. See ../NOTICE.md for provenance.
import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, realpathSync, writeFileSync, statSync } from 'node:fs';
import { resolve, dirname, join, relative, extname, isAbsolute } from 'node:path';
import { args, browserExecutable, number, localFile, freshOutput, json, run, subtitleTracks } from './lib.mjs';
import { VisualQa, inspectGeometry } from './visual-qa.mjs';
import { owningDirection, verifyDirectedExport } from './review.mjs';

const started=performance.now(),a=args();
for(const key of Object.keys(a)) if(!['in','out','audio','stills','job','qa','clip','checkpoint','reuse','cache','ranges','capture','draft','replay','scene-hash'].includes(key)) throw Error(`Unknown option: ${key}`);
if(a['scene-hash']!==undefined&&(!a.replay||!/^[a-f0-9]{64}$/.test(a['scene-hash'])))throw Error('Use --scene-hash <sha256> only for a verified legacy replay');
for(const key of ['cache','replay'])if(a[key]!==undefined&&a[key]!=='yes')throw Error('Use --'+key+' yes');
if(a.ranges!==undefined&&(!a.cache||!a.ranges))throw Error('Use --ranges <asset map> with --cache yes');
if(a.draft!==undefined&&(a.draft!=='auto'||a.qa))throw Error('Use --draft auto without full-resolution visual QA');
const capture=a.capture??(a.draft||a.cache?'fast':'standard');
if(!['standard','fast'].includes(capture))throw Error('Use --capture standard or --capture fast');
const source=localFile(a.in), root=realpathSync(dirname(source));
if(extname(source).toLowerCase()!=='.html') throw Error('Render input must be authored local HTML, not a website or reference recording');
const audio=a.audio ? localFile(a.audio) : null;
const stills=a.stills===undefined ? null : a.stills.split(',').map(t=>number(t,undefined,0,120));
if(stills && (stills.length<1||stills.length>6))throw Error('Use 1-6 still times');
if(a.qa!==undefined && (a.qa!=='yes'||!stills))throw Error('Use --qa yes with --stills');
const resume=a.checkpoint!==undefined||a.reuse!==undefined||Boolean(a.cache);
if(resume&&(stills||(a.checkpoint!==undefined&&a.checkpoint!=='yes')||(a.reuse!==undefined&&!a.reuse)))
 throw Error('Use --checkpoint yes or --reuse <previous-render> only with a clip or an approved movie');
let clip;
if(a.clip!==undefined){
 const parts=a.clip.split(',');
 if(stills || parts.length!==2 || parts.some(part=>!part.trim()))throw Error('Use --clip start,end or --stills');
 const [start,end]=parts.map(part=>number(part,undefined,0,120));
 if(end<=start || end-start>5+1e-9)throw Error('Preview interval must be positive and at most five seconds');
 clip={start,end};
}
let jobPath,jobBytes,directed;
if(a.replay&&(!a.job||stills||clip))throw Error('Use --replay yes only with a delivered directed --job and a full render');
const owner=!stills&&!clip ? owningDirection(source) : null;
if(owner&&(!a.job||localFile(a.job)!==owner))throw Error('Use the directed project job.json for full export');
if(a.job && !stills && !clip){
 jobPath=localFile(a.job);jobBytes=readFileSync(jobPath);
 const job=JSON.parse(jobBytes);
 if(job.stage!==(a.replay?'delivered':'approved')||typeof job.approval?.message!=='string'||!job.approval.message.trim()||realpathSync(resolve(dirname(jobPath),job.approval.source))!==source)throw Error('Job needs explicit user approval for this scene before MP4 rendering');
 if(a.replay){
  const {video,sha256,source:delivered}=job.deliverables??{},base=dirname(jobPath);
  if(!job.direction||owner!==jobPath||typeof video!=='string'||!video.toLowerCase().endsWith('.mp4')||
    !/^[a-f0-9]{64}$/.test(sha256)||delivered!==job.approval.source)throw Error('Replay needs a verified directed delivery');
  const movie=localFile(resolve(base,video)),rel=relative(base,movie);
  if(rel.startsWith('..')||isAbsolute(rel)||statSync(movie).size>2**30||
    createHash('sha256').update(readFileSync(movie)).digest('hex')!==sha256)throw Error('Delivered movie changed before replay');
 }
 if(Object.hasOwn(job,'direction')){
  directed=job;
  verifyDirectedExport(job,jobPath,source,audio);
 }
}
const checkpoint=resume||directed?(await import('./render-checkpoint.mjs')).createCheckpoint({
 source,out:a.out,reuse:a.reuse,jobPath,jobBytes,audio,clip,cache:Boolean(a.cache),ranges:a.ranges
}):null;
// Early deliveries recorded the cut and MP4 only. Require a separately verified
// tree digest for those. Never override a digest sealed by a later delivery.
if(a.replay){
 const expected=directed.deliverables.sceneSha256??a['scene-hash'];
 if(!expected||expected!==checkpoint.sceneSha256)throw Error('Replay requires the verified SHA-256 of the entire scene tree');
}
const out=freshOutput(a.out);
const qa=a.qa ? new VisualQa(stills) : null;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf','.json':'application/json'};
// Only this authored scene directory is served, on a random loopback port. No directory listing.
const errors=[];
const server=createServer((req,res)=>{
 try {
  const path=realpathSync(resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname)));
  const rel=relative(root,path);
  if(rel.startsWith('..')||isAbsolute(rel)||!statSync(path).isFile()) throw Error('Outside scene');
  const bytes=readFileSync(path);
  checkpoint?.checkResource(path,bytes);
  res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream','Cache-Control':'no-store'});res.end(bytes);
 } catch(error) {
  if(checkpoint)errors.push('Failed to serve scene resource: '+error.message);
  res.writeHead(404);res.end('Not found');
 }
});
let browser, qaError;
try {
 const executablePath=browserExecutable();
 await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
 const origin=`http://127.0.0.1:${server.address().port}`;
 browser=await chromium.launch({executablePath,headless:true,chromiumSandbox:true,args:['--disable-background-networking']});
 const context=await browser.newContext({viewport:{width:1280,height:720},deviceScaleFactor:1,serviceWorkers:'block',acceptDownloads:false});
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
 if(checkpoint)await context.routeWebSocket('**/*',socket=>{errors.push('Live data cannot be checkpointed');socket.close()});
 const page=await context.newPage();
 if(checkpoint)page.on('requestfailed',()=>errors.push('Resource request failed during checkpoint render'));
 page.on('pageerror',e=>errors.push(e.message));
 if(qa){
  page.on('requestfailed',request=>qa.resource(request.url(),request.failure()?.errorText ?? 'request failed'));
  page.on('response',response=>{if(response.status()>=400)qa.resource(response.url(),`HTTP ${response.status()}`);});
 }
 await page.goto(`${origin}/${encodeURIComponent(source.slice(dirname(source).length+1))}`,{waitUntil:'load'});
 await page.waitForFunction(()=>window.__video && typeof window.__video.seek==='function',null,{timeout:15000});
 const info=await page.evaluate(()=>({duration:window.__video.duration,fps:window.__video.fps,size:window.__video.size}));
 const duration=number(info.duration,undefined,0.1,120),fps=number(info.fps,undefined,1,60,true);
 if(directed)verifyDirectedExport(directed,jobPath,source,audio,info);
 const viewWidth=number(info.size?.[0],undefined,64,1920,true),viewHeight=number(info.size?.[1],undefined,64,1920,true);
 if(viewWidth%2||viewHeight%2)throw Error('MP4 dimensions must be even');
 // Keep CSS layout and the seek clock intact. Round only the delivery surface for H.264.
 const scale=a.draft&&Math.max(viewWidth,viewHeight)>960 ? 0.5 : 1;
 const pngWidth=viewWidth*scale,pngHeight=viewHeight*scale;
 const width=pngWidth+pngWidth%2,height=pngHeight+pngHeight%2;
 const padding=width!==pngWidth||height!==pngHeight;
 const settings={...info,size:stills?[pngWidth,pngHeight]:[width,height],capture,
  ...(checkpoint?{sceneSha256:checkpoint.sceneSha256}:{}),
  ...(a.replay?{replay:true}:{}),...(a.draft?{draft:true,layout:info.size}:{})};
 // Exclude the end uniformly, including lengths such as 2.2 * 25 = 55.00000000000001.
 const frameAt=time=>Math.ceil(time*fps-1e-9);
 const sceneFrames=frameAt(duration);
 if(sceneFrames>3600)throw Error('Maximum 3600 frames per render');
 // Snap to the first source frame at or after each boundary.
 const firstFrame=clip ? frameAt(clip.start) : 0;
 const stopFrame=clip ? frameAt(clip.end) : sceneFrames;
 const count=stopFrame-firstFrame;
 if(clip && (clip.end>duration || (clip.start===0&&clip.end===duration) || count<1 || count>=sceneFrames)){
  throw Error('A preview must contain a proper subset of the scene frames');
 }
 await page.setViewportSize({width:viewWidth,height:viewHeight});
 const cdp=capture==='fast'||scale!==1?await context.newCDPSession(page):null;
 if(scale!==1)await cdp.send('Emulation.setDeviceMetricsOverride',{
  width:viewWidth,height:viewHeight,deviceScaleFactor:scale,mobile:false
 });
 await page.evaluate(()=>document.fonts.ready);
 if(stills?.some(t=>t>=duration))throw Error('Still time must be within scene duration');
 if(checkpoint){
  const runtime=await page.evaluate(()=>({language:navigator.language,scale:devicePixelRatio,
   timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,agent:navigator.userAgent}));
  checkpoint.begin({width,height,fps,duration,firstFrame,count,clip:Boolean(clip),...(padding?{pngWidth,pngHeight}:{})},
   {...runtime,chrome:browser.version(),capture,draft:Boolean(a.draft),layout:info.size},executablePath);
 }
 const shoot=async()=>{
  let png;
  if(capture==='fast'){
   let timer;
   try{
    const shot=await Promise.race([
     cdp.send('Page.captureScreenshot',{format:'png',optimizeForSpeed:true,fromSurface:true}),
     new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('PNG capture timed out')),15000)})
    ]);
    png=Buffer.from(shot.data,'base64');
   }finally{clearTimeout(timer)}
  }else png=await page.screenshot({animations:'allow',timeout:15000});
  if(png.readUInt32BE(16)!==pngWidth||png.readUInt32BE(20)!==pngHeight)throw Error('Unexpected screenshot dimensions');
  return png;
 };
 const renderStart=performance.now();
 const times=stills || Array.from({length:count},(_,i)=>(firstFrame+i)/fps);
 const seek=async i=>{
  checkpoint?.beforeSeek(firstFrame+i);
  const missing=await page.evaluate(async ({t,inspect,waitFonts})=>{
   await window.__video.seek(t);
   if(waitFonts){
    await document.fonts.ready;
    for(const font of document.fonts)if(font.status==='error')throw Error('Font load failed: '+font.family);
   }
   const images=[...document.images];
   if(!inspect){await Promise.all(images.map(img=>img.decode()));return [];}
   const decoded=await Promise.allSettled(images.map(img=>img.decode()));
   const missing=decoded.flatMap((result,index)=>result.status==='rejected' ? [[images[index].currentSrc || images[index].src,'image decode failed']] : []);
   await document.fonts.ready;
   for(const font of document.fonts){if(font.status==='error')missing.push([font.family,'font load failed']);}
   return missing;
  },{t:times[i],inspect:Boolean(qa),waitFonts:Boolean(checkpoint)});
  if(errors.length)throw Error(errors.join('\n'));
  for(const [url,message] of missing)qa.resource(url,message);
 };
 for(let i=0;i<times.length;i++){
  await seek(i);
  if(checkpoint)await checkpoint.capture(i,shoot,async index=>{await seek(index);return shoot()});
  else {
   const png=await shoot();
   writeFileSync(join(out,`${i+1}`.padStart(4,'0')+'.png'),png,{flag:'wx'});
   if(qa)qa.frame(times[i],png,await page.evaluate(inspectGeometry));
  }
  if(i%fps===0)console.log(`render ${i}/${times.length}`);
 }
 if(checkpoint&&errors.length)throw Error(errors.join('\n'));
 const renderEnd=performance.now();
 await browser.close();browser=null;
 if(stills){json(join(out,'preview.json'),{source,...settings,times});console.log(out);}
 else {
 const encode=['-n','-xerror','-framerate',String(fps),'-start_number','1','-start_number_range','1',
  '-i',join(out.replaceAll('%','%%'),'%04d.png')];
 const start=firstFrame/fps;
 const output=join(out,a.draft?'draft.mp4':clip?'preview.mp4':a.replay?'replay.mp4':'video.mp4');
 const staged=checkpoint?join(out,'.pending.mp4'):output;
 if(audio){
  if(clip)encode.push('-ss',String(start));
  encode.push('-i',audio);
 }
 encode.push('-map','0:v');if(audio)encode.push('-map','1:a:0','-af','apad','-c:a','aac');
 const pad=padding?`pad=${width}:${height}:0:0,`:'';
 encode.push('-t',String(count/fps),'-vf',pad+'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-c:v','libx264','-preset',a.draft?'veryfast':'medium','-crf',a.draft?'23':'18','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv','-movflags','+faststart',staged);
 const encoding=performance.now();
 run(encode);
 const encoded=performance.now();
 if(subtitleTracks(staged).length)throw Error('Unexpected separate subtitle tracks in render');
 if(checkpoint){
  if(directed)verifyDirectedExport(directed,jobPath,source,audio,info);
  checkpoint.publish(staged,output);
  console.log('checkpoint '+JSON.stringify(checkpoint.stats));
 }
 const now=performance.now(),timingMs={setup:Math.round(renderStart-started),frames:Math.round(renderEnd-renderStart),
  encode:Math.round(encoded-encoding),verify:Math.round(now-encoded),total:Math.round(now-started)};
 console.log('timingMs '+JSON.stringify(timingMs));
 json(join(out,'frames.json'),{input:source,fps,start,count,width,height,duration:count/fps,capture,timingMs,
  ...(a.draft?{draft:true,layout:info.size}:{}),
  ...(checkpoint?{checkpoint:checkpoint.stats}:{})});
 if(clip){
  json(join(out,'preview.json'),{source,audio,...settings,requested:clip,start,duration:count/fps,frames:count,output});
 } else {
  json(join(out,'render.json'),{source,audio,...settings,frames:count,output});
 }
 console.log(output);
 }
} catch(error) {
 if(!qa)throw error;
 qaError=error.message;
 console.error(qaError);
} finally {
 if(browser)await browser.close();
 server.closeAllConnections();await new Promise(r=>server.close(r));
}
if(qa){
 const report=qa.report(qaError);
 json(join(out,'qa.json'),report);
 process.exitCode=report.status==='problem' ? 1 : report.status==='not-run' ? 2 : 0;
}
