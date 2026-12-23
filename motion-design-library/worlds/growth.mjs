import {node, group, instance, round, bounded, random} from './world.mjs';
import {broadCrown,leafyVine} from './lush.mjs';
import {ground} from './landscape.mjs';

const {sin,cos,PI}=Math;
const mesh=()=>({version:1,vertices:[],triangles:[]});
const vec=(...v)=>v.map(round);

// An irregular crown with a shaded core and separate projecting leaf clusters.
export function crown(rng,clusters) {
  const m=mesh(), n=7;
  m.vertices.push([0,-.49,0],[0,.67,0]);
  for(let j=0;j<2;j++) for(let i=0;i<n;i++) {
    const a=(i+.43*j)*2*PI/n, r=.7+rng()*.46;
    m.vertices.push(vec(cos(a)*r,j*.48-.18+rng()*.19,r*sin(a)));
    const b=i+2, c=(i+1)%n+2;
    m.triangles.push([0,b,c],[b,b+n,c],[c,b+n,c+n],[1,c+n,b+n]);
  }
  for(let i=0;i<clusters;i++) {
    const a=i*2.4, t=rng()*.96-.31;
    const r=.78-.61*t*t+rng()*.21;
    const x=cos(a)*r,z=sin(a)*r;
    const k=m.vertices.length, w=.19+rng()*.21;
    m.vertices.push(vec(x*.64,t-.08,z*.64),vec(x-w*sin(a),t+.11,z+w*cos(a)),
      vec(1.37*x,t+rng()*.45-.26,1.37*z),vec(x+w*sin(a),t-.07,z-w*cos(a)));
    m.triangles.push([k,k+1,k+2],[k,k+2,k+3]);
  }
  return m;
}

// Cross sections follow the trunk, so a branch can bend over the camera.
function branch(m,path,n=7) {
  const base=m.vertices.length;
  for(const [j,[x,y,z,r]] of path.entries()) {
    const a=path[Math.max(0,j-1)],b=path[Math.min(path.length-1,j+1)];
    const angle=Math.atan2(b[0]-a[0],b[1]-a[1]);
    for(let i=0;i<n;i++) {
      const q=i*2*PI/n, s=r*(1+.13*sin(i*11+j*2)), k=base+n*j+i;
      m.vertices.push(vec(x+s*cos(q)*cos(angle),y-s*cos(q)*sin(angle),z+s*sin(q)));
      const next=base+n*j+(i+1)%n;
      if(j) m.triangles.push([k-n,k,next],[k-n,next,next-n]);
    }
  }
}

function leafyStrand(rng,length,curl) {
  const stem=mesh(),leaves=mesh();
  const steps=Math.max(5,Math.ceil(length*4));
  const path=[];
  for(let i=0;i<=steps;i++) {
    const t=i/steps, x=curl*t+.11*sin(9*t),z=.12*cos(7*t);
    const y=-length*t;
    path.push([x,y,z,.028-.017*t]);
    for(let j=0;j<2;j++) {
      const a=i*2.4+j*3.14, r=(.22+rng()*.22)*(1-.59*t), k=leaves.vertices.length;
      const u=cos(a)*r,v=sin(a)*r;
      leaves.vertices.push(vec(x,y,z),vec(x+.6*u-.39*v,y+.026,z+.6*v+.39*u),
        vec(x+u,y-.9*r,z+v),vec(x+.6*u+.39*v,y-.07,z+.6*v-.39*u));
      leaves.triangles.push([k,k+1,k+2],[k,k+2,k+3]);
    }
  }
  branch(stem,path,3);
  return {stem,leaves};
}

function overgrowth({rng,seed},l) {
  const id=l.id,nodes=[],meshes={},components={};
  for(let i=0;i<4;i++) {
    const curl=(rng()-.5)*1.2;
    const {leaves,stem}=leafyStrand(rng,3,curl);
    const name=id+'Ivy'+i;
    meshes[name]=l.lush?leafyVine(random(seed,name),3,curl):leaves;
    meshes[name+'Stem']=stem;
    components[name]=[node('leaves',l.colors[i%l.colors.length],[0,0,0],{mesh:name}),
      node('stem','bark',[0,0,0],{mesh:name+'Stem'})];
  }
  for(const [x,y,z,width,drop,count,yaw=0] of l.runs) {
    bounded(count,1,200,'overgrowth.count');
    const a=yaw*PI/180;
    for(let j=0;j<count;j++) {
      const d=((j+rng())/count-.5)*width;
      const s=.56+.79*rng(),len=drop*(.13+.87*rng()**2);
      nodes.push(instance('vine'+nodes.length,id+'Ivy'+j%4,vec(x+d*cos(a),y,z-d*sin(a)),
        [0,round(rng()*360),0],vec(s,len/3,s)));
    }
  }
  return {nodes:[group(id,l.position??[0,0,0],nodes,l.rotation,l.scale)],meshes,components};
}

function banyans({rng,terrain},l) {
  const id=l.id,wood=mesh(),meshes={},nodes=[];
  branch(wood,[[0,-.42,0,1.57],[.13,1,0,1.19],[-.38,3,.04,.91],[-.32,5,.1,.77],
    [.29,6.8,.15,.67],[1.9,8.42,.2,.51],[4.35,9.03,.16,.37],[7.13,9.55,.2,.21],[9.3,10.6,0,.07]],11);
  for(let i=0;i<11;i++) {
    const a=i*2.4, x=cos(a),z=sin(a),d=2.44+rng()*2;
    branch(wood,[[0,3.35,0,.32],[x*.82,1.66,z*.84,.47],[x*1.3,.63,z*1.4,.46],
      [x*d*.73,.28,z*d*.73,.25],[x*d,-.22,z*d,.13]],6);
  }
  const children=[node('timber','bark',[0,0,0],{mesh:id+'Bole'})];
  for(let i=0;i<4;i++) meshes[id+'Crown'+i]=l.lush?broadCrown(rng,107):crown(rng,92);
  for(let i=0;i<12;i++) {
    const side=i%2?1:-1,x=side*(1.1+4.7*rng()),z=5.7*(rng()-.5),y=8+4*rng();
    branch(wood,[[0,4+i*.15,0,.43],[x*.44,6.85,z*.3,.27],[x*.92,y-.9,z*.69,.17],[x,y,z,.05]]);
    for(let j=0;j<3;j++) {
      children.push(node('leaf'+i+'n'+j,l.colors[(i+j)%l.colors.length],
        vec(x+rng()*2-1,y+.61*j,z+rng()*2.2-1),{mesh:id+'Crown'+j},[0,i*43,0],[2,1.5,2]));
    }
  }
  for(let j=0;j<7;j++) children.push(node('bough'+j,l.colors[j%l.colors.length],
    [4+j,9.8+.2*j,.36*sin(j)],{mesh:id+'Crown3'},[4,73*j,4],[1.85,1.45,1.82]));
  meshes[id+'Bole']=wood;
  for(const [i,[x,z,yaw,s]] of l.sites.entries()) {
    nodes.push(instance(id+i,id,[x,ground(terrain,x,z),z],[0,yaw,0],[s,s,s]));
  }
  return {meshes,components:{[id]:children},nodes};
}
// Pointed, folded fronds and a fan of individually modelled red bracts.
function bracts(rng,count,flower) {
  const m=mesh();
  for(let i=0;i<count;i++) {
    const angle=i*2.4, c=cos(angle),s=sin(angle);
    const length=flower?.22+rng()*.1:.5+rng()*.69;
    const h=flower?.28:.61+rng()*.48;
    const width=flower?.07:.16;
    const start=flower?.43+i*.064:0;
    const k=m.vertices.length;
    m.vertices.push([0,start,0]);
    for(let j=1;j<4;j++) {
      const t=j/4, r=t*length, y=start+h*t*(flower?(.41+.59*t):(2.06-1.46*t));
      for(const side of [-1,0,1]) {
        const w=side*width*sin(t*PI);
        m.vertices.push(vec(c*r-s*w,y-Math.abs(w)*.6,s*r+c*w));
      }
      const b=k+3*j-2;
      if(j===1) m.triangles.push([k,b+1,b],[k,b+2,b+1]);
      else for(let a=b;a<b+2;a++) m.triangles.push([a-3,a-2,a],[a,a-2,a+1]);
    }
    m.vertices.push(vec(c*length,start+h*(flower?1:.6),s*length));
    m.triangles.push([k+7,k+8,k+10],[k+8,k+9,k+10]);
  }
  if(flower) branch(m,[[0,0,0,.019],[0,.94,0,.014]],4);
  return m;
}

function beds({rng,terrain},l) {
  const id=l.id,nodes=[],meshes={},components={};
  meshes[id+'Flower']=bracts(rng,9,true);
  meshes[id+'Frond']=bracts(rng,9,false);
  meshes[id+'Bush']=l.lush?broadCrown(rng,65):crown(rng,22);
  components[id+'Bloom']=[node('rosette',l.colors[0],[0,0,0],{mesh:id+'Frond'}),
    node('flower',l.flower,[0,0,0],{mesh:id+'Flower'})];
  for(const [x,y,z,width,depth,size,count,type] of l.patches) {
    bounded(count,1,300,'beds.count');
    for(let i=0;i<count;i++) {
      const u=x+width*(rng()-.5),v=z+depth*(rng()-.5);
      const h=y??ground(terrain,u,v), r=size*(.51+.73*rng());
      const p=vec(u,h,v), rot=vec(0,rng()*360,0),scale=vec(r,r*(.8+rng()*.5),r);
      const name='plant'+nodes.length;
      if(type==='bloom') nodes.push(instance(name,id+'Bloom',p,rot,scale));
      else nodes.push(node(name,l.colors[i%l.colors.length],p,{mesh:id+(type==='bush'?'Bush':'Frond')},rot,scale));
    }
  }
  return {nodes:[group(id,[0,0,0],nodes)],meshes,components};
}
export const growth={banyans:{generate:banyans,depends:['terrain']},overgrowth:{generate:overgrowth},
  beds:{generate:beds,depends:['terrain']}};
