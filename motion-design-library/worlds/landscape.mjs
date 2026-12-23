import {node,round,bounded,group} from './world.mjs';
const {sin,cos,hypot,abs,max,min}=Math;
const smooth = x => { x=max(0,min(1,x));return x*x*(3-2*x); };
export function channel(t,x) {
  return t.center + t.meander*(sin(x*.07)+.35*sin(x*.19));
}
export function elevation(t,x,z) {
  const shore=smooth((abs(z-channel(t,x))-t.halfWidth)/t.bank);
  const wild=smooth((abs(x)-19)/24)+smooth((-z-32)/26)+smooth((z-58)/35);
  let y=t.bed+(t.shelf-t.bed)*shore;
  y+=shore*wild*(4.4+3*sin(x*.24+z*.15)+2*cos(x*.49-z*.27)+1.2*sin(x*2+z)+.5*cos(z*2.7));
  for (const [cx,cz,r,h] of t.hills) y+=h*smooth(1-hypot(x-cx,z-cz)/r);
  return round(y);
}
// Evaluate precisely the same diagonal used to triangulate the height field.
export function ground(t,x,z) {
  const s=t.step,i=Math.floor(x/s)*s,j=Math.floor(z/s)*s,u=(x-i)/s,v=(z-j)/s;
  const a=elevation(t,i,j), b=elevation(t,i+s,j), c=elevation(t,i,j+s), d=elevation(t,i+s,j+s);
  return round(u+v<=1 ? a+(b-a)*u+(c-a)*v : d+(c-d)*(1-u)+(b-d)*(1-v));
}
function valley({terrain:t},l) {
  const n=2*t.radius/t.step;
  if(!Number.isInteger(n) || !Number.isInteger(t.radius/t.step)) throw Error('terrain.radius must be divisible by step');
  bounded(n,4,300,'terrain grid'); bounded(t.bank,.1,100,'terrain.bank');
  const vertices=[],triangles=[];
  for(let j=0;j<=n;j++) for(let i=0;i<=n;i++) {
    const x=i*t.step-t.radius,z=j*t.step-t.radius,k=vertices.length;
    vertices.push([x,elevation(t,x,z),z]);
    if(i<n && j<n) triangles.push([k,k+n+1,k+1],[k+1,k+n+1,k+n+2]);
  }
  return {meshes:{[l.id]:{version:1,vertices,triangles}},nodes:[node(l.id,l.material,[0,0,0],{mesh:l.id})]};
}
function ridges({rng,draft},l) {
  const nodes=[];
  for(let i=0;i<l.count;i++) {
    const a=6.283185*(i+rng()*.7)/l.count,r=l.distance+rng()*l.spread;
    const h=(.42+.75*rng())*l.height,m=6+rng()*12;
    const x=cos(a)*r,z=sin(a)*r;
    const profile=[[m*1.6,-7],[m*1.2,h*.33],[m*.84,h*.45],[m*.72,h*.75],[m*.46,h*.79],[m*.37,h*.98],[m*.18,h]];
    const geo={kind:'rock',segments:draft?7:13,profile,radial_jitter:.34,vertical_jitter:1.9};
    nodes.push(node('peak'+i,l.material,[x,0,z],{geometry:geo}));
  }
  return {nodes:[group(l.id,[0,0,0],nodes)]};
}
function lake({terrain:t},l) {
  return {water:[{center:[0,t.level,t.center],size:l.size,detail:l.detail,lod:2,
    shallow_color:[.09,.61,.53],deep_color:[.016,.26,.3],depth:3,ripple:.28,roughness:.32,
    waves:[{wavelength:3.6,amplitude:.08,direction:32,speed:l.speed},
      {wavelength:1.7,amplitude:.045,direction:152,speed:l.speed*.7}]}]};
}

function crags({rng,terrain:t},l) {
  const nodes=[],prototypes={};
  for(let i=0;i<5;i++) prototypes[l.id+i]={kind:'rock',segments:8+i,radial_jitter:.29,vertical_jitter:.12,
    profile:[[1.3,-.48],[1,.09],[1.06,.34],[.79,.58],[.72,.88],[.46,1]]};
  const add=(x,y,z,w,h,d,m)=>nodes.push(node('b'+nodes.length,m,[x,y,z].map(round),
    {prototype:l.id+Math.floor(rng()*5)},[0,round(rng()*360),0],[w,h,d].map(round)));
  for(let i=0;i<l.count;i++){
    const s=i%2?1:-1,x=(rng()-.5)*146;
    if(abs(x)<6 || abs(x-l.bridgeX)<3 || l.gaps.some(a=>abs(a-x)<3.15)) continue;
    const size=.32+rng()**2*2.7;
    const z=channel(t,x)+s*(t.halfWidth+2+rng()*3.8);
    const top=ground(t,x,z)+size*(.6+rng());
    add(x,-2,z,size,Math.max(1,top+2),size*.86,rng()<.45?'cliff':'basalt');
    add(x,.05,z-s*(3+rng()*4),size*.61,size*.83,size*.72,'cliff');
  }

  // Outcrops break up the continuous cliff on the steep side of each bank.
  for(let i=0;i<138;i++) {
    const x=(rng()-.5)*95,s=i%3? -1:1;
    if(abs(x-l.bridgeX)<2.9 || l.gaps.some(a=>abs(a-x)<2.88)) continue;
    const z=channel(t,x)+s*(t.halfWidth+.86+rng()*.82),w=1+rng()*2.2;
    const h=t.shelf-1.6+rng()*2.3;
    if(l.openBank && s>0 && x>=l.openBank[0] && x<=l.openBank[1]){
      // Preserve the generator stream used by the opposite bank.
      for(let n=0;n<6;n++)rng();
      continue;
    }
    add(x,-1,z,w,h,1.6+rng()*.57,rng()<.5?'basalt':'cliff');
    add(x,h-1.82,z,w*.83,1.22+rng()*.54,1.35,'moss');
  }
  for(let i=0;i<l.spurs;i++){
    const x=(rng()-.5)*155,z=(rng()-.5)*161;
    if(hypot(x,z)<32 || abs(x)<25 && z>-43 || abs(z-channel(t,x))<13) continue;
    const h=(.3+rng()**2)*(abs(x)>49||z<-45?22:8);
    const y=ground(t,x,z)-1.4,w=2+rng()*4.6;
    add(x,y,z,w,h,w*.85,'cliff');
    add(x,y+h*.89,z,w*.63,h*.15,w*.49,'moss');
  }
  // Keep the random sequence stable on the rest of the riverbank.
  const clear=l.clear??[];
  if(!Array.isArray(clear)||clear.some(r=>!Array.isArray(r)||r.length!==4||
    !r.every(Number.isFinite)||r[2]<0||r[3]<0))throw Error('Invalid crags.clear');
  const kept=nodes.filter(({transform:{position:[x,,z]}})=>
    !clear.some(([cx,cz,w,d])=>abs(x-cx)<w&&abs(z-cz)<d));
  return {nodes:[group(l.id,[0,0,0],kept)],prototypes};
}
function cataracts({terrain:t,rng},l) {
  const meshes={},nodes=[],particles=[];
  for(const [index,[cx,width]] of l.sites.entries()) {
    const z=channel(t,cx)-t.halfWidth-t.bank-1.6;
    const y=ground(t,cx,z)+.33,drop=y-t.level,travel=6.9;
    if(drop<1) throw Error('Waterfall '+index+' needs a bank above the water');
    const vertices=[],triangles=[];
    for(let i=0;i<=24;i++) {
      const u=i/24,off=(u-.5)*width,rough=rng()*.52;
      for(let j=0;j<=16;j++) {
        const a=j/16,k=vertices.length,dx=off*(1+.18*a)+.14*sin(a*8+u*5);
        vertices.push([cx+dx,y+.035*sin(6*u)-drop*(1.12*a**2.6),z+(travel+rough)*a+.2*sin(12*u+4*a)].map(round));
        if(i<24&&j<16) triangles.push([k,k+1,k+17],[k+1,k+18,k+17]);
      }
    }
    const name=l.id+'Fall'+index;
    meshes[name]={version:1,vertices,triangles};
    nodes.push(node(name,'foam',[0,0,0],{mesh:name}));
    const pool=[cx,t.level+.22,z+travel];
    particles.push({position:[cx,y+.19,z+1.58],shape:{kind:'box',size:[width,.15,.3]},
      rate:175*l.speed,count:550,start:-4,lifetime:[1.32/l.speed,1.56/l.speed],
      velocity:[0,-.8*l.speed,4.35*l.speed],gravity:[0,-10*l.speed**2,0],drag:.15,velocity_spread:[.35,.24,.3],
      size:[.052,.124],streak:.046,color:[[.76,.94,1],[.87,.97,1]],opacity:[.69,.06],water:'clip'});
    particles.push({position:pool,shape:{kind:'box',size:[width+.8,.24,1.7]},start:-4,count:240,rate:154,
      lifetime:[.52,1.33],velocity:[0,3.8,1.14],velocity_spread:[2.3,1.8,1.9],gravity:[0,-9,0],
      color:[[.83,1,1],[.54,.87,.96]],size:[.057,.16],opacity:[.95,0],water:'clip',streak:.019});
    particles.push({position:pool,shape:{kind:'box',size:[width,.34,1.9]},start:-7,count:46,rate:9,
      lifetime:[2.9,5],velocity:[0,1,.41],wind:[1.6,.7,.42],drag:.58,
      size:[.85,3.45],soft_depth:1,texture:.75,opacity:[.37,0],color:[[.76,.95,.98],[.89,.94,.98]]});
  }
  return {meshes,nodes,particles};
}
export const landscape={
  cataracts:{generate:cataracts,depends:['terrain']},crags:{generate:crags,depends:['terrain']},
  valley:{generate:valley,depends:['terrain']},ridges:{generate:ridges},
  lake:{generate:lake,depends:['terrain']}
};
