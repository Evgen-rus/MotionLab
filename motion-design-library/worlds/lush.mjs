import {bounded,group,node,round,random} from './world.mjs';
const {sin,cos,PI,max,abs,pow}=Math;
function countInRange(value,min,max,field) {
  if(!Number.isSafeInteger(value)) throw Error('Expected integer '+field);
  return bounded(value,min,max,field);
}
const vec=(...p)=>p.map(round);
const mesh=()=>({version:1,vertices:[],triangles:[]});

// Leaf panels curve along the midrib. Both sides of the fold catch the key light.
export function leaf(m,p,a,length,width,lift,droop,roll,steps=5) {
  const c=cos(a),s=sin(a),k=m.vertices.length;
  for(let i=0;i<=steps;i++){
    const t=i/steps,w=width*(.013+pow(sin(PI*t),.78))*(1.18-.42*t);
    const bend=length*(lift*t-droop*t*t);
    for(let j=-1;j<=1;j++){
      const u=w*j;
      m.vertices.push(vec(p[0]+length*c*t-u*s,p[1]+bend+roll*u-.38*abs(u),p[2]+length*s*t+u*c));
    }
    const q=k+i*3;
    if(i)for(let j=0;j<2;j++)m.triangles.push([q-3+j,q-2+j,q+j],[q+j,q-2+j,q+1+j]);
  }
}
export function broadCrown(rng,count,steps=2) {
  const m=mesh();
  for(let i=0;i<count;i++){
    const a=i*2.39996, y=rng()*1.02-.38;
    const r=(.19+.73*Math.sqrt(rng()))*(1-.92*y*y);
    const p=[r*cos(a),y,r*sin(a)];
    leaf(m,p,a+rng()*.8-.4,.24+.39*rng(),.09+.131*rng(),.46+rng()*.87,.58+.85*rng(),rng()-.5,steps);
  }
  return m;
}
export function palmFan(rng) {
  const m=mesh();
  for(let n=0;n<13;n++){
    const a=n*2.39996,c=cos(a),s=sin(a),r=1.26+.67*rng(),rise=.47+.91*rng(),fall=rise+.49*rng();
    const stem=m.vertices.length;
    for(let i=0;i<=21;i++){
      const t=i/21,b=stem+i*2,w=.03*(1-t)+.004;
      const x=c*r*t,z=s*r*t,y=rise*t-fall*t*t;
      m.vertices.push(vec(x-s*w,y,z+c*w),vec(x+s*w,y,z-c*w));
      if(i) m.triangles.push([b-2,b-1,b],[b-1,b+1,b]);
      if(i<2)continue;
      for(const side of [-1,1]){
        const length=.051+(.352+.15*rng())*sin(PI*t)**.69;
        leaf(m,[x,y,z],a+side*(1.36-.69*t),length,.04+.015*rng(),.06-.55*t,.674+.31*rng(),.36*side,2);
      }
    }
  }
  return m;
}

export function leafyVine(rng,length,curl){
  const m=mesh();
  for(let j=0;j<=17;j++){
    const t=j/17,y=-length*t;
    const p=[curl*t+.11*sin(9*t),y,.12*cos(7*t)];
    const a=j*2.4,size=(.19+.14*rng())*(1-.58*t);
    leaf(m,p,a,size,size*.42,-.13,.9+rng()*.5,rng()-.5);
  }
  return m;
}

// Slowly varying ridgelines, stratified limestone and projecting rock shelves.
function needles({rng},l){
  const nodes=[],meshes={},id=l.id;
  const segments=countInRange(l.segments??39,12,64,'peak.segments'),rows=countInRange(l.rows??54,16,88,'peak.rows');
  const count=countInRange(l.count,2,120,'peak.count');
  const variants=countInRange(l.variants,1,120,'peak.variants');
  for(let n=0;n<variants;n++){
    const m=mesh(),phase=rng()*6;
    for(let j=0;j<=rows;j++)for(let i=0;i<segments;i++){
      const a=i*2*PI/segments,t=j/rows;
      const flutes=.092*sin(a*5+phase+t*1.7)+.065*sin(11*a+t*2.4)+.083*sin(3*a-phase+t*5);
      const taper=1.12-.54*t-.24*t**5-.31*t**22;
      const r=max(.015,(taper+flutes+(.043*sin(t*36+phase)+.04*sin(t*78+a*2))*(1-t))*(.91+.194*rng()));
      const y=t+.043*sin(3*a+phase+t*3)+.019*(rng()-.5);
      m.vertices.push(vec(r*cos(a)+.08*sin(4*t+phase),y,r*sin(a)+.13*sin(t*7)));
      if(j){
        const b=j*segments+i,c=j*segments+(i+1)%segments;
        m.triangles.push([b-segments,b,c],[b-segments,c,c-segments]);
      }
    }
    const k=rows*segments;
    for(let i=1;i<segments-1;i++)m.triangles.push([k,k+i+1,k+i]);
    meshes[id+'Peak'+n]=m;
  }
  meshes[id+'Grove']=broadCrown(random(variants,id),47);
  for(let i=0;i<count;i++){
    const a=(i+rng()*.55)*2*PI/count,d=l.distance+rng()*l.spread;
    const x=d*cos(a), z=d*sin(a),h=l.height*(.39+.65*rng()),r=4.6+rng()*9.1;
    const [cx,cz,height,width]=l.sites?.[i]??[x,z,h,r];
    const p=vec(cx,-3,cz),rot=vec(0,rng()*360,0);
    nodes.push(node('peak'+i,l.material,p,{mesh:id+'Peak'+i%variants},rot,vec(width,height,width*.91)));
    for(let j=0;j<9;j++) {
      const q=j*2.4,t=.68+.29*rng(),b=width*(.91-.61*t);
      nodes.push(node('grove'+i+'n'+j,j%3?'deep':'leaf',
        vec(cx+cos(q)*b,height*t-3,cz+sin(q)*b),{mesh:id+'Grove'},[0,j*47,0],vec(width*.34,1.95,width*.34)));
    }
  }
  return {meshes,nodes:[group(id,[0,0,0],nodes)]};
}

// A repeatable bank of water filaments with slightly different ballistic arcs.
function streams({rng},l){
  const nodes=[],meshes={};
  const count=countInRange(l.count,1,1024,'streams.count');
  if(!Array.isArray(l.sites)||!l.sites.length||l.sites.length*count*64>5000000) throw Error('Invalid streams.sites');
  for(const [i,[x,y,z,width,drop,run]] of l.sites.entries()){
    if(![x,y,z,width,drop,run].every(Number.isFinite)||width<=0||drop<=0) throw Error('Invalid streams.sites['+i+']');
    const m=mesh();
    for(let j=0;j<count;j++){
      const k=m.vertices.length,q=(j+rng())/count,dx=(q-.5)*width;
      const w=width*(.63+rng()**2*2.17)/count,s=run*(.976+rng()*.164);
      const v=rng()*.114,phase=rng()*6;
      for(let f=0;f<=32;f++){
        const t=f/32;
        const cx=dx*(1+.16*t)+.11*sin(8*t+5*q)+.064*sin(15*t+phase)+.044*t*sin(f*2.54+phase);
        const cy=v-drop*1.11*t**2.6+.044*sin(2*f+phase);
        const cz=s*t+.21*sin(12*q+4*t)+.097*cos(28*t+phase)+.106*t*sin(1.66*f+phase);
        for(const side of [-1,1])m.vertices.push(vec(cx+side*w*(.41+.286*sin(17*t+phase)+.23*t),cy,cz+side*.028));
        const b=k+f*2;
        if(f)m.triangles.push([b-2,b-1,b],[b,b-1,b+1]);
      }
    }
    const name=l.id+'Flow'+i;
    meshes[name]=m;
    nodes.push(node(name,l.material,[x,y,z],{mesh:name}));
  }
  return {meshes,nodes:[group(l.id,[0,0,0],nodes)]};
}
export const lush={needles:{generate:needles},streams:{generate:streams}};
