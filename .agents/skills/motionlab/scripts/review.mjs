// A local decision record, not proof of identity. Only the director records replies in job.json.
import {createHash} from 'node:crypto';
import {lstatSync,readFileSync,realpathSync,existsSync} from 'node:fs';
import {resolve,dirname,relative,isAbsolute,join,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {args,localFile} from './lib.mjs';

const requireThat=(ok,msg)=>{if(!ok)throw Error(msg)};
const text=v=>typeof v==='string'&&v.trim().length>0;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const stable=v=>JSON.stringify(v,(_,x)=>x && typeof x==='object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])) : x);
const signature=v=>hash(stable(v));
const select=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,obj[k]??null]));

function asset(root,name){
  requireThat(text(name)&&!isAbsolute(name)&&!/[\\:\x00-\x1f]/.test(name),'Use relative project paths with /');
  const parts=name.split('/');
  let current=root;
  for(const part of parts){
    requireThat(part&&part!=='.'&&part!=='..'&&!/[. ]$/.test(part)&&
      !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),'Unsafe review path');
    current=join(current,part);
    const stat=lstatSync(current);
    requireThat(!stat.isSymbolicLink() && relative(realpathSync(current),current)==='','Linked review asset');
  }
  const info=lstatSync(current);
  requireThat(info.isFile()&&info.size>0,'Empty or missing review file: '+name);
  return current;
}

function proof(root,files){
  requireThat(Array.isArray(files)&&files.length>0 && files.length<=128 &&
    files.every(text) && new Set(files).size===files.length,'List distinct review materials');
  return Object.fromEntries(files.map(file=>[file,hash(readFileSync(asset(root,file)))]));
}

// Each decision covers the earlier choices. Nothing here approves a stage on the user's behalf.
export function reviewStatus(job,root){
  const d=job.direction;
  requireThat(d?.version===1&&job.brief&&Number.isInteger(job.revision)&&job.revision>0,'Invalid directed project');
  let previous=null;
  for(const step of ['story','look','cut']){
    const item=d[step], accepted=step==='cut'?job.approval:d.accepted?.[step];
    if(!item)return {step,state:'draft',ready:false};
    requireThat(text(item.summary),'Describe the visible result for '+step);
    const fields={previous,summary:item.summary};
    if(step==='story'){
      requireThat(text(job.brief.audience)&&text(job.brief.goal)&&text(item.review),'Missing viewer, goal or story review');
      requireThat(Array.isArray(item.beats)&&item.beats.length>=2&&item.beats.every((beat,i)=>
        text(beat.action)&&Number.isFinite(beat.start)&&beat.start>=0&&beat.start<job.brief.durationSeconds&&
        (i?beat.start>item.beats[i-1].start:beat.start===0)),'Story needs ordered actions starting at zero');
      Object.assign(fields,select(job.brief,['goal','audience','message','content','cta','durationSeconds','constraints']),
        {beats:item.beats,review:item.review});
    }else{
      requireThat(Array.isArray(item.files)&&item.files.some(f=>/\.(png|webp|jpe?g)$/i.test(f)),'Show a real still first');
      fields.materials=proof(root,item.files);
      if(step==='look'){
        Object.assign(fields,select(job.brief,['format','resolution','font','palette','placement','platform']));
        fields.typography=job.typography??null;
      }else{
        requireThat(text(item.review)&&text(item.scene)&&Array.isArray(item.inputs)&&
          item.files.some(f=>/\.mp4$/i.test(f)),'Final review needs a clip, scene, inputs and an independent check');
        requireThat(item.mix===null||text(item.mix),'Declare cut.mix as a project path or null for silence');
        Object.assign(fields,{revision:job.revision,brief:job.brief,review:item.review,audio:job.audio??null,
          scene:item.scene,mix:item.mix,inputs:proof(root,[item.scene,...item.inputs,...(item.mix?[item.mix]:[])])});
      }
    }
    const stamp=Object.fromEntries(Object.entries(fields).map(([key,value])=>[key,signature(value)]));
    const changed=[...new Set([...Object.keys(stamp),...Object.keys(accepted?.stamp??{})])]
      .filter(key=>stamp[key]!==accepted?.stamp?.[key]);
    if(!text(accepted?.message)||changed.length){
      return {step,state:accepted?.stamp?'changed':'awaiting',ready:false,
        changed:accepted?.stamp?changed:[],summary:item.summary,stamp};
    }
    previous=signature(stamp);
  }
  return {ready:true,step:'cut',state:'accepted'};
}

export function verifyDirectedExport(job,jobPath,source,audio,info){
  const root=dirname(jobPath);
  const result=reviewStatus(job,root);
  requireThat(result.ready,'Review required: '+result.step+' '+result.state+' '+(result.changed??[]).join(', '));
  const {scene,mix}=job.direction.cut;
  requireThat(asset(root,scene)===source,'Different scene from the reviewed cut');
  requireThat((mix===null?null:asset(root,mix))===audio,'Different soundtrack from the reviewed cut');
  if(info)requireThat(info.fps===job.brief.fps&&info.duration===job.brief.durationSeconds&&
    stable(info.size)===stable(job.brief.resolution),'Render settings differ from the reviewed cut');
}

// Discover the owning job even when a caller omits --job. Leave ordinary standalone scenes alone.
export function owningDirection(source){
  const root=resolve('projects'),rel=relative(root,source);
  if(isAbsolute(rel)||rel.startsWith('..'+sep)||rel.split(sep).length<2)return null;
  const path=join(root,rel.split(sep)[0],'job.json');
  if(!existsSync(path))return null;
  const job=JSON.parse(readFileSync(path,'utf8'));
  return Object.hasOwn(job,'direction')?realpathSync(path):null;
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  try{
    const a=args();
    requireThat(Object.keys(a).length===1&&a.job,'Usage: node review.mjs --job <job.json>');
    const path=localFile(a.job);
    console.log(JSON.stringify(reviewStatus(JSON.parse(readFileSync(path,'utf8')),dirname(path)),null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
