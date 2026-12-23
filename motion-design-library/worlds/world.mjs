import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';

export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const read = path => JSON.parse(readFileSync(path, 'utf8'));
export const save = (path, data, indent = 0) => writeFileSync(path, JSON.stringify(data, (k,v) => {
  if (typeof v === 'number' && !Number.isFinite(v)) throw Error('Non-finite coordinate at ' + k);
  return v;
}, indent) + '\n', {flag:'wx'});
export function idOf(value) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_-]{0,62}$/i.test(value)) throw Error('Invalid asset ID: ' + value);
  return value;
}
export function random(seed, name) {
  let x = parseInt(sha(seed + '/' + name).slice(0,8),16) || 1;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
}
export function bounded(n,min,max,field) {
  if (!Number.isFinite(n) || n < min || n > max) throw Error(field+' outside '+min+'..'+max);
  return n;
}
export const round = x => Math.round(x*10000)/10000;
export const xyz = v => Array.isArray(v) && v.length===3 && v.every(Number.isFinite);
export const transform = (position,rotation,scale) => ({position,rotation,scale});
export const node = (id, material, position, shape, rotation, scale) =>
  ({id,material,transform:transform(position,rotation,scale),...shape});
export const box = (id,mat,pos,size,bevel=0,rot) => node(id,mat,pos,{geometry:{kind:'box',size,bevel}},rot);
export const group = (id,pos,children,rot,scale) => node(id,undefined,pos,{children},rot,scale);
export const instance = (id,component,pos,rot,scale) => node(id,undefined,pos,{component},rot,scale);

// A take only replaces the camera. It never imports or runs an asset generator.
export function take(scene,keys) {
  if (!Array.isArray(keys) || !keys.length) throw Error('Empty camera route');
  let last=-1;
  for (const [t,p,q,fov] of keys) {
    if (!Number.isFinite(t) || t<0 || t<=last || !xyz(p) || !xyz(q) ||
        Math.hypot(p[0]-q[0],p[2]-q[2])<1e-5) throw Error('Invalid camera key at '+t);
    bounded(fov,10,145,'fov'); last=t;
  }
  const [,position,target,fov_deg]=keys[0];
  const camera={position,target,fov_deg,near:0.07,far:700};
  const animation=(scene.animation??[]).filter(a=>a.target!=='$camera');
  if (keys.length>1) ['position','target','fov_deg'].forEach((property,i)=>{
    animation.push({target:'$camera',property,keys:keys.map(k=>({time:k[0],value:k[i+1]}))});
  });
  return {...scene,camera,animation};
}

const arrays=['nodes','water','particles','point_lights','animation'];
const maps=['components','prototypes','meshes'];
// Only explicitly registered, trusted generators run. Cache identity includes the
// implementation, deterministic stream, parameters and declared upstream layers.
export function build(config,out,registry,revision,previous) {
  const started=performance.now();
  if (config.version!==1 || !Number.isSafeInteger(config.seed) || config.seed<0 ||
      !Array.isArray(config.layers) || !config.layers.length) throw Error('Expected world v1, seed and layers');
  const scene={version:1,seed:config.seed,...config.environment,materials:config.materials};
  for (const k of arrays) scene[k]=[];
  for (const k of maps) scene[k]=Object.create(null);
  const old=previous && read(join(previous,'index.json'));
  const index={version:1,revision,layers:Object.create(null)};
  mkdirSync(out);
  const assets=join(out,'parts'); mkdirSync(assets);
  for (const layer of config.layers) {
    const id=idOf(layer.id);
    if (Object.hasOwn(index.layers,id)) throw Error('Duplicate layer '+id);
    if (!Object.hasOwn(registry,layer.kind)) throw Error('Unknown kit: '+layer.kind);
    const {generate,depends=[]}=registry[layer.kind];
    const deps=Object.fromEntries(depends.map(k=>{
      if(!Object.hasOwn(config,k)) throw Error(id+' needs '+k);
      return [k,config[k]];
    }));
    const key=sha(JSON.stringify([revision,config.seed,config.draft??false,layer,deps]));
    const hit=old?.layers?.[id]?.key===key;
    const filename=id+'.json';
    let part;
    if (hit) {
      const bytes=readFileSync(join(previous,'parts',filename));
      if (sha(bytes)!==old.layers[id].hash) throw Error('Corrupt cached layer '+id);
      part=JSON.parse(bytes);
    } else {
      part=structuredClone(generate({...deps,seed:config.seed,draft:!!config.draft,rng:random(config.seed,id)},layer));
    }
    // Store a small manifest for each layer. Mesh payloads live only once, in
    // renderer-ready files. Reuse verifies bytes without parsing the mesh.
    const path=join(assets,filename);
    const files=Object.create(null);
    // Near meshes are standalone resources. Do not include them in scene.meshes:
    // the renderer only keeps the selected detail levels resident.
    for(const [name,value] of Object.entries(part.details??{})) {
      if(config.environment?.large_world!==true) throw Error('Detail layer requires large_world');
      const basename=idOf(name)+'.near.json', file='parts/'+basename;
      if(hit) {
        const payload=readFileSync(join(previous,file));
        if(sha(payload)!==old.layers[id].files[basename]) throw Error('Corrupt cached detail '+name);
        writeFileSync(join(out,file),payload,{flag:'wx'});
      } else save(join(out,file),value);
      files[basename]=sha(readFileSync(join(out,file)));
      part.details[name]=file;
    }
    for(const [name,value] of Object.entries(part.textures??{})) {
      const file='parts/'+idOf(name)+'.png';
      const bytes=hit?readFileSync(join(previous,file)):value;
      const digest=sha(bytes);
      if(hit && digest!==old.layers[id].files[name+'.png']) throw Error('Corrupt cached texture '+name);
      writeFileSync(join(out,file),bytes,{flag:'wx'});
      files[name+'.png']=digest;
      part.textures[name]=file;
    }
    for (const k of arrays) if(part[k]) scene[k].push(...part[k]);
    for (const k of maps) for(const [name,value] of Object.entries(part[k]??{})) {
      idOf(name);
      if (Object.hasOwn(scene[k],name)) throw Error('Duplicate '+k+'/'+name);
      if (k==='meshes') {
        const file='parts/'+name+'.mesh.json';
        const dest=join(out,file);
        if(hit) {
          const payload=readFileSync(join(previous,file));
          if(sha(payload)!==old.layers[id].files[name]) throw Error('Corrupt cached mesh '+name);
          writeFileSync(dest,payload,{flag:'wx'});
        } else save(dest,value);
        files[name]=sha(readFileSync(dest));
        part.meshes[name]=scene.meshes[name]=file;
      } else scene[k][name]=value;
    }
    save(path,part);
    index.layers[id]={key,hash:sha(readFileSync(path)),files,reused:hit};
  }
  const world=take(scene,[config.home]);
  save(join(out,'world.json'),config,2);
  save(join(out,'scene.json'),world);
  save(join(out,'routes.json'),config.routes,2);
  save(join(out,'index.json'),index,2);
  return {ms:round(performance.now()-started),sceneBytes:Buffer.byteLength(JSON.stringify(world)),
    reused:Object.keys(index.layers).filter(id=>index.layers[id].reused),
    generated:Object.keys(index.layers).filter(id=>!index.layers[id].reused)};
}
