
import {node,round,group,instance,bounded,random} from './world.mjs';
import {ground,channel} from './landscape.mjs';
import {crown} from './growth.mjs';
import {broadCrown,palmFan} from './lush.mjs';

const {sin,cos,abs,hypot}=Math;
const vec=(...a)=>a.map(round);
const mesh=()=>({version:1,vertices:[],triangles:[]});
// Bent, folded leaves. The centre vein and tips are vertices in world space.
function rosette(rng,count,long) {
  const m=mesh();
  for(let i=0;i<count;i++) {
    const theta=6.283*i/count+rng()*.46,r=(.78+rng()*.5)*(long?1.4:1);
    const h=(.46+rng()*.83)*(long?.72:1),w=long?.167:.209;
    const c=cos(theta),s=sin(theta),base=m.vertices.length;
    m.vertices.push([0,0,0]);
    for(let j=1;j<=4;j++) {
      const t=j/5,x=r*t,y=h*(1.8*t-(long?2.16:1.28)*t*t);
      const half=w*sin(Math.PI*t)*(.81+.4*rng());
      for(const k of [-1,0,1]) m.vertices.push(vec(x*c-k*s*half,y-abs(k)*half*.58,x*s+k*c*half));
      const b=base+1+(j-1)*3;
      if(j===1) m.triangles.push([base,b+1,b],[base,b+2,b+1]);
      else for(let k=b;k<b+2;k++) m.triangles.push([k-3,k-2,k],[k,k-2,k+1]);
    }
    const p=m.vertices.length;
    m.vertices.push(vec(r*c,h*(long?-.36:.52),r*s));
    m.triangles.push([p-3,p-2,p],[p-2,p-1,p]);
  }
  return m;
}
function forest({terrain:t,rng,seed},l) {
  const details={};
  bounded(l.density,0,2,'density');
  const id=l.id,nodes=[],meshes={},components={},prototypes={},animation=[];
  const twig=(id,material,p,h,r,tip,rot)=>node(id,material,p,{geometry:{
    kind:'cylinder',height:h,radius:r,top_radius:tip,segments:6}},rot);
  meshes[id+'Fan']=l.lush?palmFan(random(seed,id+'Feather')):rosette(random(seed,id+'Fan'),10,true);
  meshes[id+'Leaf']=rosette(random(seed,id+'Leaf'),8,false);
  const foliage=name=>l.lush?{mesh:name,near_detail:{source:'parts/'+name+'.near.json',distance:bounded(l.nearDistance,1,250,'forest.nearDistance')}}:l.clusters?{mesh:name}:{prototype:name};
  if(l.lush && (!Number.isInteger(l.clusters)||!Number.isInteger(l.nearClusters))) throw Error('Expected integer forest.clusters and forest.nearClusters');
  if(l.lush || l.clusters) bounded(l.clusters,1,120,'forest.clusters');
  if(l.farClusters) meshes[id+'Far']=(l.lush?broadCrown:crown)(random(seed,id+'Far'),bounded(l.farClusters,1,120,'forest.farClusters'));
  for(let n=0;n<3;n++) {
    const name=id+'Tree'+n;
    if(l.lush) {
      meshes[name]=broadCrown(random(seed,name),l.clusters);
      details[name]=broadCrown(random(seed,name),bounded(l.nearClusters,l.clusters,220,'forest.nearClusters'));
    } else if(l.clusters) meshes[name]=crown(random(seed,name),l.clusters);
    else prototypes[name]={kind:'rock',segments:7+n,profile:[[.46,-.31],[1,.09],[.81,.44],[.28,.65]],
      radial_jitter:.37,vertical_jitter:.19};
    const children=[twig('bole','bark',[0,2.1,0],5.4,.28,.13,[0,0,4])];
    for(let j=0;j<4;j++) {
      const u=j*2.4+n,q= j===3?0:1.2;
      if(q) children.push(twig('limb'+j,'bark',[q*.5*cos(u),3.75,q*.5*sin(u)],2.61,.14,.08,[0,-u*180/Math.PI,-34]));
      children.push(node('crown'+j,['deep','leaf','canopy','leaf'][(j+n)%4],vec(q*cos(u),4.4+.41*j,q*sin(u)),
        foliage(name),[0,j*46,0],[1.84,1.58,1.91]));
    }
    components[name]=children;
  }
  components[id+'Palm']=[twig('trunk','bark',[0,2.14,0],4.6,.18,.093,[0,0,5]),
    node('lower','leaf',[-.2,4.32,0],{mesh:id+'Fan'},undefined,[1.72,1.8,1.72]),
    node('top','lime',[-.2,4.62,0],{mesh:id+'Fan'},[3,54,8],[1.24,2.04,1.24])];
  for(let i=0;i<Math.floor(l.density*l.count);i++) {
    const x=(rng()-.5)*157,z=(rng()-.5)*154,d=abs(z-channel(t,x));
    if(d<t.halfWidth+t.bank-.75 || l.clear.some(([a,b,w,h])=>abs(x-a)<w&&abs(z-b)<h)) continue;
    const s=.54+rng()**1.5*1.35,y=ground(t,x,z),p=vec(x,y-.2,z);
    if(hypot(x,z)>53) {
      nodes.push(node('d'+i,rng()<.53?'leaf':'deep',vec(x,y+1,z),
        l.farClusters?{mesh:id+'Far'}:foliage(id+'Tree0'),[0,i%360,0],vec(3.35*s,5*s,3.35*s)));
    } else {
      nodes.push(instance('t'+i,id+'Tree'+i%3,p,[0,round(rng()*360),0],vec(s,s,s)));
    }
  }
  for(const [i,[x,z,s]] of l.palms.entries()) {
    nodes.push(instance('p'+i,id+'Palm',vec(x,ground(t,x,z)-.13,z),[0,i*49,0],[s,s,s]));
    if(i<6) animation.push({target:'/'+id+'/p'+i+'/top',property:'rotation',keys:Array.from({length:17},(_,j)=>
      ({time:j,value:vec(2+sin(j*1.47+i)*4,54,8+cos(j+i)*4)})),easing:'ease_in_out'});
  }
  for(let i=0;i<l.shrubs*l.density;i++) {
    const [cx,cz,w,d]=l.beds[i%l.beds.length],x=cx+(rng()-.5)*w,z=cz+(rng()-.5)*d;
    if(abs(z-channel(t,x))<t.halfWidth-1) continue;
    const s=.36+rng()**2*1.58;
    if(l.clearShrubs?.some(([a,b,w,h])=>abs(x-a)<w&&abs(z-b)<h)) {rng();continue;}
    nodes.push(node('f'+i,['lime','canopy','leaf','fern','deep'][i%5],vec(x,ground(t,x,z)-.04,z),
      {mesh:id+'Leaf'},[0,i%360,0],vec(s,s*(1+rng()*.77),s)));
  }
  return {nodes:[group(id,[0,0,0],nodes)],components,prototypes,meshes,details,animation};
}
function creepers({rng},l) {
  const nodes=[],meshes={[l.id+'Leaf']:rosette(rng,5,false)};
  const tendril={kind:'cylinder',height:1,radius:.034,segments:4};
  for(const [x,y,z,span,drop,count] of l.runs) {
    for(let i=0;i<count;i++) {
      const u=x+(rng()-.5)*span,v=z+(rng()-.5)*.51,len=drop*(.17+.83*rng()**2),s=.31+.55*rng();
      nodes.push(node('v'+nodes.length,'deep',vec(u,y-len/2,v),{prototype:l.id+'Stem'},undefined,vec(1,len,1)));
      for(const t of [0,.48,.96]) {
        const f=s*(1-t*.58);
        nodes.push(node('l'+nodes.length,t===0?'lime':'leaf',vec(u,y-len*t,v),
          {mesh:l.id+'Leaf'},[0,i*44,18],vec(f,.8*f,f)));
      }
    }
  }
  return {nodes:[group(l.id,[0,0,0],nodes)],meshes,prototypes:{[l.id+'Stem']:tendril}};
}
export const botany={forest:{generate:forest,depends:['terrain']},creepers:{generate:creepers}};
