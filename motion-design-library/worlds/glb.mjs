import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {idOf,read,sha} from './world.mjs';

// BARI uses right-handed ZYX Euler angles in degrees. glTF stores xyzw.
function quaternion(angles) {
  const [x,y,z]=angles.map(n=>n*Math.PI/360);
  const [a,b,c]=[x,y,z].map(Math.cos), [d,e,f]=[x,y,z].map(Math.sin);
  return [d*b*c-a*e*f,a*e*c+d*b*f,a*b*f-d*e*c,a*b*c+d*e*f];
}

function normals({vertices,triangles}) {
  const sums=vertices.map(()=>[0,0,0]);
  for(const indices of triangles) {
    const [a,b,c]=indices.map(i=>vertices[i]);
    const [x,y,z]=b.map((n,i)=>n-a[i]),[u,v,w]=c.map((n,i)=>n-a[i]);
    for(const i of indices) {
      sums[i][0]+=y*w-z*v; sums[i][1]+=z*u-x*w; sums[i][2]+=x*v-y*u;
    }
  }
  return sums.map(p=>{
    const len=Math.hypot(...p);
    return len?p.map(n=>n/len):[0,1,0];
  });
}

const pad=n=>(4-n%4)%4;
function header(...values) {
  const out=Buffer.alloc(values.length*4);
  values.forEach((n,i)=>out.writeUInt32LE(n,i*4));
  return out;
}

// Export an independent, static mesh layer with its transforms and base maps.
// Only consume verified part files, with no external URI or texture dependency.
export function exportLayer(dir,layer,out) {
  const entry=read(join(dir,'index.json')).layers[idOf(layer)];
  if(!entry) throw Error('Unknown layer '+layer);
  function bytes(file,hash) {
    const data=readFileSync(join(dir,'parts',file));
    if(!hash||sha(data)!==hash) throw Error('Invalid layer data '+file);
    return data;
  }
  const part=JSON.parse(bytes(layer+'.json',entry.hash)), materials=read(join(dir,'scene.json')).materials;
  const g={asset:{version:'2.0',generator:'MotionLab'},scene:0,scenes:[],nodes:[],meshes:[],
    materials:[],accessors:[],bufferViews:[],buffers:[]};
  const chunks=[],loaded=new Map(),surfaces=new Map(),textures=new Map();
  let size=0;
  function view(data,target) {
    const index=g.bufferViews.push({buffer:0,byteOffset:size,byteLength:data.length,target})-1;
    const alignment=pad(data.length);
    chunks.push(data,Buffer.alloc(alignment)); size+=data.length+alignment;
    return index;
  }
  function attribute(rows,type,bounds=false) {
    const indices=type==='SCALAR';
    const data=indices?new Uint32Array(rows.flat()):new Float32Array(rows.flat());
    const a={bufferView:view(Buffer.from(data.buffer),indices?34963:34962),componentType:indices?5125:5126,
      type,count:indices?data.length:rows.length};
    if(bounds) {
      a.min=[Infinity,Infinity,Infinity]; a.max=a.min.map(x=>-x);
      for(let i=0;i<data.length;i++) {
        const k=i%3;
        a.min[k]=Math.min(a.min[k],data[i]); a.max[k]=Math.max(a.max[k],data[i]);
      }
    }
    return g.accessors.push(a)-1;
  }
  function texture(path) {
    if(textures.has(path)) return textures.get(path);
    const name=Object.keys(part.textures??{}).find(k=>'parts/'+k+'.png'===path);
    if(!name) throw Error('Texture must belong to layer '+layer);
    const file=idOf(name)+'.png', bufferView=view(bytes(file,entry.files[file]));
    const source=(g.images??=[]).push({name,bufferView,mimeType:'image/png'})-1;
    const index=(g.textures??=[]).push({source})-1;
    textures.set(path,index);
    return index;
  }
  function material(name) {
    if(surfaces.has(name)) return surfaces.get(name);
    const m=materials[name];
    if(!m) throw Error('Missing material '+name);
    const base=(m.color??[1,1,1]).map(n=>Math.pow(n,2.2));
    const pbr={baseColorFactor:[...base,1],roughnessFactor:m.roughness??.7,metallicFactor:m.metallic??0};
    if(m.texture) pbr.baseColorTexture={index:texture(m.texture)};
    const index=g.materials.push({name,doubleSided:true,pbrMetallicRoughness:pbr,
      emissiveFactor:base.map(n=>Math.min(1,n*(m.emission??0)))})-1;
    surfaces.set(name,index);
    return index;
  }
  function mesh(name,surface) {
    const key=JSON.stringify([name,surface]);
    if(loaded.has(key)) return loaded.get(key);
    if(!Object.hasOwn(part.meshes??{},name)) throw Error('Unknown mesh '+name);
    const m=JSON.parse(bytes(idOf(name)+'.mesh.json',entry.files[name]));
    const attributes={POSITION:attribute(m.vertices,'VEC3',true),NORMAL:attribute(m.normals??normals(m),'VEC3')};
    if(m.uv) attributes.TEXCOORD_0=attribute(m.uv.map(([u,v])=>[u,1-v]),'VEC2');
    const primitive={attributes,indices:attribute(m.triangles,'SCALAR'),material:material(surface)};
    const index=g.meshes.push({name,primitives:[primitive]})-1;
    loaded.set(key,index);
    return index;
  }
  function node(n) {
    if(n.component||n.geometry||n.prototype||(!n.mesh&&!n.children?.length))
      throw Error('Expected static mesh or group '+n.id);
    const t=n.transform??{};
    const data={name:n.id,translation:t.position,scale:t.scale,rotation:t.rotation&&quaternion(t.rotation)};
    if(n.mesh) data.mesh=mesh(n.mesh,n.material);
    if(n.children?.length) data.children=n.children.map(node);
    return g.nodes.push(data)-1;
  }
  if(!part.nodes?.length||part.animation?.length) throw Error('Expected static layer with nodes');
  g.scenes.push({name:layer,nodes:part.nodes.map(node)});
  g.buffers.push({byteLength:size});
  const json=Buffer.from(JSON.stringify(g)), len=json.length+pad(json.length);
  writeFileSync(out,Buffer.concat([header(0x46546c67,2,28+len+size,len,0x4e4f534a),
    json,Buffer.alloc(len-json.length,32),header(size,0x004e4942),...chunks]),{flag:'wx'});
  return {out,meshes:g.meshes.length,nodes:g.nodes.length,bytes:28+len+size};
}
