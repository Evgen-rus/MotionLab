// Time-based seek -> screenshot -> ffmpeg. See ../NOTICE.md for provenance.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync, realpathSync, writeFileSync, statSync } from 'node:fs';
import { resolve, dirname, join, relative, extname, isAbsolute } from 'node:path';
import { args, browserExecutable, number, localFile, freshOutput, json, run } from './lib.mjs';
import { VisualQa, inspectGeometry } from './visual-qa.mjs';

const a=args();
for(const key of Object.keys(a)) if(!['in','out','audio','stills','job','qa','clip','checkpoint','reuse'].includes(key)) throw Error(`Unknown option: ${key}`);
const source=localFile(a.in), root=realpathSync(dirname(source));
if(extname(source).toLowerCase()!=='.html') throw Error('Render input must be authored local HTML, not a website or reference recording');
const audio=a.audio ? localFile(a.audio) : null;
const stills=a.stills===undefined ? null : a.stills.split(',').map(t=>number(t,undefined,0,120));
if(stills && (stills.length<1||stills.length>6))throw Error('Use 1-6 still times');
if(a.qa!==undefined && (a.qa!=='yes'||!stills))throw Error('Use --qa yes with --stills');
const resume=a.checkpoint!==undefined||a.reuse!==undefined;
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
let jobPath,jobBytes;
if(a.job && !stills && !clip){
 jobPath=localFile(a.job);jobBytes=readFileSync(jobPath);
 const job=JSON.parse(jobBytes);
 if(job.stage!=='approved'||typeof job.approval?.message!=='string'||!job.approval.message.trim()||realpathSync(resolve(dirname(jobPath),job.approval.source))!==source)throw Error('Job needs explicit user approval for this scene before MP4 rendering');
}
const checkpoint=resume?(await import('./render-checkpoint.mjs')).createCheckpoint({
 source,out:a.out,reuse:a.reuse,jobPath,jobBytes,audio,clip
}):null;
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
 const width=number(info.size?.[0],undefined,64,1920,true),height=number(info.size?.[1],undefined,64,1920,true);
 if(width%2||height%2)throw Error('MP4 dimensions must be even');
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
 await page.setViewportSize({width,height});
 await page.evaluate(()=>document.fonts.ready);
 if(stills?.some(t=>t>=duration))throw Error('Still time must be within scene duration');
 if(checkpoint){
  const runtime=await page.evaluate(()=>({language:navigator.language,scale:devicePixelRatio,
   timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,agent:navigator.userAgent}));
  checkpoint.begin({width,height,fps,duration,firstFrame,count,clip:Boolean(clip)},
   {...runtime,chrome:browser.version()},executablePath);
 }
 const times=stills || Array.from({length:count},(_,i)=>(firstFrame+i)/fps);
 for(let i=0;i<times.length;i++){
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
  },{t:times[i],inspect:Boolean(qa),waitFonts:resume});
  if(errors.length)throw Error(errors.join('\n'));
  for(const [url,message] of missing)qa.resource(url,message);
  const shoot=()=>page.screenshot({animations:'allow',timeout:15000});
  if(checkpoint)await checkpoint.capture(i,shoot);
  else {
   const png=await shoot();
   writeFileSync(join(out,`${i+1}`.padStart(4,'0')+'.png'),png,{flag:'wx'});
   if(qa)qa.frame(times[i],png,await page.evaluate(inspectGeometry));
  }
  if(i%fps===0)console.log(`render ${i}/${times.length}`);
 }
 if(checkpoint&&errors.length)throw Error(errors.join('\n'));
 await browser.close();browser=null;
 if(stills){json(join(out,'preview.json'),{source,...info,times});console.log(out);}
 else {
 const encode=['-n','-xerror','-framerate',String(fps),'-start_number','1','-start_number_range','1',
  '-i',join(out.replaceAll('%','%%'),'%04d.png')];
 const start=firstFrame/fps;
 const output=join(out,clip ? 'preview.mp4' : 'video.mp4');
 const staged=checkpoint?join(out,'.pending.mp4'):output;
 if(audio){
  if(clip)encode.push('-ss',String(start));
  encode.push('-i',audio);
 }
 encode.push('-map','0:v');if(audio)encode.push('-map','1:a:0','-af','apad','-c:a','aac');
 encode.push('-t',String(count/fps),'-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-c:v','libx264','-preset','medium','-crf','18','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv','-movflags','+faststart',staged);
 run(encode);
 if(checkpoint){
  checkpoint.publish(staged,output);
  console.log('checkpoint '+JSON.stringify(checkpoint.stats));
 }
 json(join(out,'frames.json'),{input:source,fps,start,count,width,height,duration:count/fps,
  ...(checkpoint?{checkpoint:checkpoint.stats}:{})});
 if(clip){
  json(join(out,'preview.json'),{source,audio,size:info.size,fps,requested:clip,start,duration:count/fps,frames:count,output});
 } else {
  json(join(out,'render.json'),{source,audio,...info,frames:count,output});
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
