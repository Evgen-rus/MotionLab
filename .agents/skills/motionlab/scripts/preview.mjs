import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {args,localFile,freshOutput,json,number,run} from './lib.mjs';
const a=args();
for(const key of Object.keys(a))if(!['in','out'].includes(key))throw Error(`Unknown option: ${key}`);
const manifest=localFile(a.in),views=JSON.parse(readFileSync(manifest,'utf8'));
if(!Array.isArray(views)||views.length<1||views.length>3)throw Error('Provide 1-3 design variants or storyboard views');
for(const v of views)if(typeof v.name!=='string'||!v.name.trim()||typeof v.source!=='string')throw Error('Each view needs name and source');
const out=freshOutput(a.out),cards=[],tiles=[];
const storyboard = views.length === 1;
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
for(let i=0;i<views.length;i++){
 const v=views[i],source=localFile(resolve(dirname(manifest),v.source)),dest=join(out,`вариант-${i+1}`),requestedTimes=v.times||[1];
 if(!Array.isArray(requestedTimes)||requestedTimes.length<1||requestedTimes.length>3)throw Error('Use 1-3 stills per view');
 const times = requestedTimes.map(time => number(time, undefined, 0, 120));
 const r=spawnSync(process.execPath,[fileURLToPath(new URL('render.mjs',import.meta.url)),'--in',source,'--out',dest,'--stills',times.join(',')],{stdio:'inherit'});
 if(r.error||r.status!==0)throw Error('Preview failed; partial outputs retained');
 const frames = times.map((time,index) => ({time, file: String(index + 1).padStart(4,"0") + ".png"}));
 const selected = storyboard ? frames : frames.slice(0,1);
 for (const {time,file} of selected) {
   const label = storyboard ? `${time} с` : String.fromCharCode(65+i);
   tiles.push({file: join(dest,file), label});
 }
 cards.push(`<section><h2>${escape(v.name)}</h2><p>${escape(v.description||'')}</p><div class="frames">${frames.map(({time,file})=>`<figure><img src="${encodeURIComponent(`вариант-${i+1}`)}/${file}"><figcaption>${time} с</figcaption></figure>`).join('')}</div></section>`);
}
const heading = storyboard ? 'Раскадровка' : 'Дизайн до анимации';
const prompt = storyboard
  ? 'Проверьте кадры по времени. Подтвердите раскадровку или опишите правки.'
  : 'Статичные кадры будущих сцен. Выберите вариант или опишите, что нравится и что изменить. MP4 будет создан после одобрения.';
writeFileSync(join(out,'index.html'),`<!doctype html><html lang="ru"><meta charset="utf-8"><title>${heading}</title><style>body{margin:24px;background:#101522;color:#eef3fa;font:16px/1.5 system-ui,sans-serif}main{max-width:1500px;margin:auto}section{padding:20px;margin-bottom:20px;border:1px solid #43526b;border-radius:16px}h1,h2{margin:0 0 12px}.frames{display:flex;flex-wrap:wrap;gap:16px}figure{margin:0;flex:1;min-width:240px}img{width:100%;max-height:65vh;object-fit:contain;background:#080b12}figcaption,p{color:#bbc8df}</style><main><h1>${heading}</h1><p>${prompt}</p>${cards.join('')}</main></html>`,{flag:'wx'});
// Pad thumbnails to preserve each video's aspect ratio.
const inputs=tiles.flatMap(({file})=>['-i',file]);
const filters=tiles.map(({label},i)=>`[${i}:v]scale=480:360:force_original_aspect_ratio=decrease,pad=480:416:(ow-iw)/2:40:color=0x101522,setsar=1,drawtext=font=Arial:text='${label}':x=16:y=8:fontsize=26:fontcolor=white[v${i}]`);
filters.push(tiles.length===1?'[v0]null[out]':tiles.map((v,i)=>`[v${i}]`).join('')+`hstack=inputs=${tiles.length}[out]`);
run(['-n',...inputs,'-filter_complex',filters.join(';'),'-map','[out]','-frames:v','1',join(out,'contact-sheet.png')]);
console.log(join(out,'contact-sheet.png'));
json(join(out,'preview.json'),{manifest,views,approval:'pending'});console.log(join(out,'index.html'));
