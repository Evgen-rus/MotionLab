import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync,existsSync,realpathSync,symlinkSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {freshOutput,number} from '../.agents/skills/motionlab/scripts/lib.mjs';
const id=Date.now().toString();
const base=freshOutput(`projects/Проверка извлечения ${id}`);
after(()=>rmSync(base,{recursive:true,force:true}));
function cli(script,argv,ok=true){const r=spawnSync(process.execPath,[`.agents/skills/motionlab/scripts/${script}.mjs`,...argv],{encoding:'utf8'});assert.equal(r.status===0,ok,r.stderr);return r;}
test('local video extraction, sheets, no overwrite and bounded output',()=>{
 const input=join(base,`тест видео ${id}.mp4`);
 const r=spawnSync(process.env.MOTIONLAB_FFMPEG||'ffmpeg',['-hide_banner','-loglevel','error','-n','-f','lavfi','-i','testsrc2=size=320x180:rate=10','-t','2','-c:v','libx264',input],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
 const ref=join(base,`test-ref-${id}`),sheets=join(base,`test-sheets-${id}`);
 cli('frames',['--in',input,'--out',ref,'--start','0.5','--end','1.5','--fps','10','--width','320']);
 const meta=JSON.parse(readFileSync(join(ref,'frames.json')));assert.equal(meta.count,10);assert.equal(meta.start,0.5);
 const first=readFileSync(join(ref,'0001.png'));assert.equal(first.subarray(1,4).toString(),'PNG');
 cli('sheet',['--frames',ref,'--out',sheets,'--per-sheet','6']);
 const sheet=readFileSync(join(sheets,'sheet-01.png'));assert.equal(sheet.subarray(1,4).toString(),'PNG');assert.ok(existsSync(join(sheets,'sheet-02.png')));
 writeFileSync(join(ref,'foreign.png'),'keep me');
 cli('frames',['--in',input,'--out',ref],false);assert.equal(readFileSync(join(ref,'foreign.png'),'utf8'),'keep me');assert.deepEqual(readFileSync(join(ref,'0001.png')),first);
 cli('sheet',['--frames',ref,'--out',sheets],false);assert.deepEqual(readFileSync(join(sheets,'sheet-01.png')),sheet);
 assert.throws(()=>freshOutput('.'));assert.throws(()=>freshOutput('projects'));assert.throws(()=>freshOutput('projects/../outside'));assert.throws(()=>freshOutput(join(base,'NUL')));
 const nested=freshOutput(join(base,'версии','01','превью'));assert.ok(existsSync(nested));assert.throws(()=>freshOutput(nested));
 const linked=join(base,'ссылка');symlinkSync(base,linked,process.platform==='win32'?'junction':'dir');assert.throws(()=>freshOutput(join(linked,'escape')));assert.ok(!existsSync(join(base,'escape')));rmSync(linked);
 assert.throws(()=>number('0',1,1,60));
 cli('frames',['--in',input,'--out',join(base,`bad-${id}`),'--fps','NaN'],false);
 cli('frames',['--in','https://example.com/a.mp4','--out',join(base,`url-${id}`)],false);
 console.log(`Preview: ${sheets}`);
});

test('verified reference survives relocation and rejects mismatched or escaping evidence',()=>{
 const origin=join(base,'Rev export');
 mkdirSync(join(origin,'frames'),{recursive:true});
 const video=join(base,'verified video.mp4');
 writeFileSync(video,'reference media bytes');
 const sha256=createHash('sha256').update(readFileSync(video)).digest('hex');
 const manifest={
  kind:'video',analysisStatus:'visually-analyzed',source:'../verified video.mp4',sha256,
  analysis:'analysis.md',brief:'brief.md',report:'analysis.html',videoMd:'VIDEO.md',
  shots:[{startSeconds:0,endSeconds:1,frames:['frames/first.jpg']}],
  sampling:{frames:[{file:'frames/first.jpg'}]},
 };
 for(const name of ['analysis.md','brief.md','VIDEO.md','frames/first.jpg']){
  writeFileSync(join(origin,name),name);
 }
 writeFileSync(join(origin,'analysis.html'),'<a href="../verified%20video.mp4">Исходный MP4</a>');
 const input=join(origin,'motionlab-reference.json');
 const out=join(base,'перенос');
 const make=()=>writeFileSync(input,JSON.stringify(manifest));
 make();
 cli('import-reference',['--in',input,'--out',out]);
 const imported=JSON.parse(readFileSync(join(out,'motionlab-reference.json'),'utf8'));
 assert.deepEqual(imported,{...manifest,source:'media/verified video.mp4'});
 assert.deepEqual(readFileSync(join(out,imported.source)),readFileSync(video));
 assert.match(readFileSync(join(out,manifest.report),'utf8'),/href="media\/verified%20video\.mp4"/);
 cli('import-reference',['--in',input,'--out',out],false);

 const rejected=join(base,'отклонён');
 manifest.sha256='0'.repeat(64);
 make();
 assert.match(cli('import-reference',['--in',input,'--out',rejected],false).stderr,/SHA-256/);
 manifest.sha256=sha256;
 manifest.sampling.frames[0].file='../verified video.mp4';
 make();
 assert.match(cli('import-reference',['--in',input,'--out',rejected],false).stderr,/relative/);
 assert.ok(!existsSync(rejected));
});
