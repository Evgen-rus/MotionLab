import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {cpSync,mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,relative} from 'node:path';
import {spawnSync} from 'node:child_process';

test('copied skill works in an independent project: previews, approval gate, video and reference',()=>{
 const root=mkdtempSync(join(tmpdir(),'motionlab studio ')),skill=join(root,'different skill name'),project=join(root,'проект с пробелами');
 cpSync('.agents/skills/motionlab',skill,{recursive:true,filter:p=>!p.includes('node_modules')});
 // Simulate the installed pinned package in the copied skill, with no owning repo dependency.
 cpSync('.agents/skills/motionlab/scripts/node_modules/playwright-core',join(skill,'scripts/node_modules/playwright-core'),{recursive:true});
 after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(project);const videoFolder=join(project,'projects/Русский ролик'),scene=join(videoFolder,'версии/01/сцена');cpSync(join(skill,'assets'),scene,{recursive:true});
 const source=join(scene,'scene.html');
 function cli(script,flags,ok=true){const r=spawnSync(process.execPath,[join(skill,'scripts',script+'.mjs'),...flags],{cwd:project,encoding:'utf8',timeout:180000});assert.equal(r.status===0,ok,r.stderr);return r;}
 const manifest=join(project,'views.json');writeFileSync(manifest,JSON.stringify([1,2,3].map(i=>({name:`Option ${i} <script>`,source,times:[1.8]}))));
 cli('preview',['--in',manifest,'--out','projects/Русский ролик/options']);
 const gallery=readFileSync(join(project,'projects/Русский ролик/options/index.html'),'utf8');assert.ok(gallery.includes('&lt;script&gt;'));assert.ok(!gallery.includes('<script>'));
 for(const match of gallery.matchAll(/<img src="([^"]+)"/g))assert.ok(existsSync(join(videoFolder,'options',decodeURIComponent(match[1]))));
 assert.ok(existsSync(join(project,'projects/Русский ролик/options/вариант-3/0001.png')));
 const sheet=readFileSync(join(videoFolder,'options/contact-sheet.png'));assert.equal(sheet.readUInt32BE(16),1440);assert.equal(sheet.readUInt32BE(20),416);
 cli('reference',['--in',join(videoFolder,'options/вариант-3/0001.png'),'--out','projects/Русский ролик/image-ref','--roles','typography,palette']);
 const imageRef=JSON.parse(readFileSync(join(videoFolder,'image-ref/reference.json')));assert.equal(imageRef.kind,'image');assert.equal(imageRef.sampling.count,1);assert.deepEqual(imageRef.roles,['typography','palette']);
 const single=join(project,'single.json');writeFileSync(single,JSON.stringify([{name:'Раскадровка',source,times:[0.2,1.3]}]));
 cli('preview',['--in',single,'--out','projects/Русский ролик/single']);
 const storyboard=readFileSync(join(videoFolder,'single/contact-sheet.png'));
 assert.equal(storyboard.readUInt32BE(16),960);
 assert.equal(storyboard.readUInt32BE(20),416);
 const storyboardGallery=readFileSync(join(videoFolder,'single/index.html'),'utf8');
 assert.doesNotMatch(storyboardGallery,/Выберите вариант/);
 assert.match(storyboardGallery,/0\.2 с<\/figcaption>/);
 assert.match(storyboardGallery,/1\.3 с<\/figcaption>/);
 assert.ok(!existsSync(join(project,'projects/Русский ролик/options/вариант-1/video.mp4')));
 cli('preview',['--in',manifest,'--out','projects/Русский ролик/options'],false);
 const job=join(videoFolder,'job.json');writeFileSync(job,JSON.stringify({stage:'awaiting_storyboard_approval',approval:null}));
 const pendingJob=readFileSync(job);
 const clipDir=join(videoFolder,'motion-preview');
 const mix=join(videoFolder,'mix.wav');
 const tone=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=1','-af','adelay=550:all=1',mix]);
 assert.equal(tone.status,0);
 cli('render',['--in',source,'--out',clipDir,'--clip','0.51,1.01','--job',job,'--audio',mix]);
 const clip=JSON.parse(readFileSync(join(clipDir,'preview.json'),'utf8'));
 assert.equal(clip.start,13/24);
 assert.equal(clip.frames,12);
 assert.equal(clip.duration,0.5);
 assert.equal(existsSync(join(clipDir,'video.mp4')),false);
 assert.deepEqual(readFileSync(job),pendingJob);
 const samples=spawnSync('ffmpeg',['-v','error','-i',join(clipDir,'preview.mp4'),'-map','0:a','-ac','1','-ar','8000','-f','s16le','pipe:1']);
 assert.equal(samples.status,0);
 assert.ok(samples.stdout.length>=8000);
 let peak=0;
 for(let i=0;i<samples.stdout.length;i+=2)peak=Math.max(peak,Math.abs(samples.stdout.readInt16LE(i)));
 assert.ok(peak>1000,'The preview must include the tone from the chosen interval of the full mix');
 for(const [name,interval] of [['whole','0,2'],['beyond','1,2.1'],['empty','1,1'],['long','1,7']]){
  cli('render',['--in',source,'--out',join(videoFolder,name),'--job',job,'--clip',interval],false);
 }
 cli('render',['--in',source,'--out','projects/Русский ролик/pending-video','--job',job],false);assert.ok(!existsSync(join(project,'projects/Русский ролик/pending-video')));
 writeFileSync(job,JSON.stringify({stage:'approved',approval:{message:'Одобряю показанный сториборд, делай ролик',source:relative(videoFolder,source)}}));
 cli('render',['--in',source,'--out','projects/Русский ролик/approved-video','--job',job]);assert.ok(existsSync(join(project,'projects/Русский ролик/approved-video/video.mp4')));
 // Separate browser launches can round a gradient channel one level differently.
 const difference=spawnSync('ffmpeg',['-v','error','-i',join(clipDir,'0001.png'),
  '-i',join(videoFolder,'approved-video','0014.png'),'-filter_complex',
  '[0:v]format=gbrp[a];[1:v]format=gbrp[b];[a][b]blend=all_mode=difference',
  '-f','rawvideo','pipe:1']);
 assert.equal(difference.status,0,difference.stderr.toString());
 assert.ok(difference.stdout.length>0);
 assert.ok(difference.stdout.every(delta=>delta<=1),'The clip must start at source frame 14');
 cli('reference',['--in',join(project,'projects/Русский ролик/approved-video/video.mp4'),'--out','projects/Русский ролик/saved','--end','2','--roles','motion,timing']);assert.ok(existsSync(join(project,'projects/Русский ролик/saved/reference.json')));
 cli('render',['--in',source,'--out','projects/Русский ролик/bad-time','--stills','99'],false);
 const saved=readFileSync(join(videoFolder,'approved-video/video.mp4'));
 const scene2=join(videoFolder,'версии/02/сцена');cpSync(scene,scene2,{recursive:true});
 const source2=join(scene2,'scene.html');
 cli('render',['--in',source2,'--out','projects/Русский ролик/version-2','--job',job],false);
 writeFileSync(job,JSON.stringify({stage:'approved',revision:2,approval:{message:'Вторая версия одобрена',source:relative(videoFolder,source2)}}));
 cli('render',['--in',source2,'--out','projects/Русский ролик/version-2','--job',job]);
 assert.deepEqual(readFileSync(join(videoFolder,'approved-video/video.mp4')),saved);
 const moved=join(project,'projects/Перенесённый ролик');renameSync(videoFolder,moved);
 cli('render',['--in',join(moved,'версии/02/сцена/scene.html'),'--out','projects/Перенесённый ролик/повторный-рендер','--job',join(moved,'job.json')]);
 assert.ok(existsSync(join(moved,'повторный-рендер/video.mp4')));
 console.log('Portable project: Cyrillic paths, nested gallery, two revisions and moved-folder render verified');
});
