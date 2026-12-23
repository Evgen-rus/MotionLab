import {node,group,round,bounded,xyz} from './world.mjs';
const {min,max,PI,cos,sin,abs,floor,sqrt,hypot}=Math;
const vec=(...a)=>a.map(round);
const clamp=x=>min(1,max(0,x));
const smooth=x=>clamp(x)**2*(3-2*clamp(x));
const mix=(a,b,t)=>a+(b-a)*t;
function table(rng){
  const values=Float32Array.from({length:4096},()=>rng()*2-1);
  const at=(x,y)=>values[(x+113*y)&4095];
  return (x,y)=>{
    const i=floor(x),j=floor(y),s=smooth(x-i),t=smooth(y-j);
    return mix(mix(at(i,j),at(i+1,j),s),mix(at(i,j+1),at(i+1,j+1),s),t);
  };
}
function integer(x,lo,hi,name){
  if(!Number.isInteger(x)) throw Error('Expected integer '+name);
  return bounded(x,lo,hi,name);
}
function sites(layer,limit){
  if(!Array.isArray(layer.sites)||!layer.sites.length||layer.sites.length>limit) throw Error('Invalid '+layer.kind+'.sites');
  return layer.sites;
}
const mesh=(uv=false)=>({version:1,vertices:[],triangles:[],...(uv?{uv:[]}: {})});
const quad=(m,a,b,c,d)=>m.triangles.push([a,b,c],[a,c,d]);
function put(nodes,meshes,id,m,material,p=[0,0,0],rotation,scale){
  meshes[id]=m;
  nodes.push(node(id,material,p,{mesh:id},rotation,scale));
}
function palette(l) {
  if(!Array.isArray(l.colors)||!l.colors.length||l.colors.length>16)throw Error('Expected a palette');
  return l.colors;
}

// Tapered tufts of uneven triangular branchlets for the silhouette of a distant crown.
function copse(m,rng,x,y,z,r,leaves) {
  for(let k=0;k<leaves;k++){
    const a=k*2.4+sin(y),c=cos(a),s=sin(a),t=rng(),w=r*(.15+.3*rng());
    const px=x+c*r*t,py=y+r*(.53-t*t*.45+rng()*.49),pz=z+s*r*t;
    const i=m.vertices.length;
    m.vertices.push(vec(x+c*r*.22,y+r*.1,z+s*r*.22),vec(px-s*w,py,pz+c*w),
      vec(px+c*w,py+r*(rng()-.58),pz+s*w), vec(px+s*w,py+.12*r,pz-c*w));
    quad(m,i,i+1,i+2,i+3);
  }
}

// Eroded, fluted slopes. Horizontal samples wrap on the cylinder. The summit is
// closed and the trees attach to vertices of the surface, independent of view.
function massifs({rng},l){
  const nodes=[],meshes={},id=l.id,colors=palette(l);
  const field=table(rng);
  const list=sites(l,128);
  for(const [n,[x,y,z,r,h,depth,density=1]] of list.entries()){
    if(!xyz([x,y,z])||![r,h,depth].every(k=>Number.isFinite(k)&&k>0))throw Error('Invalid massif '+n);
    bounded(density,0,2,'massif.density');
    const sides=density>=.65?56:32,rows=density>=.65?64:34;
    const m=mesh(),groves=colors.map(()=>mesh());
    const offset=rng()*7,lean=.42*rng()-.21,tilt=.34*rng()-.17;
    const ledges=Array.from({length:6},()=>[rng()*.66+.15,rng()*.07+.014]);
    for(let j=0;j<=rows;j++)for(let i=0;i<sides;i++){
      const a=i*2*PI/sides,t=j/rows,c=cos(a),s=sin(a);
      const strata=field(t*12,n+6);
      const ripple=.57*field(5*c+n*13+.69*t,5*s+.84*t)+.27*field(9*c+.16*t,9*s+n*13)+.16*field(22*c+n,22*s+t);
      const scallop=.14*cos(5*a+.73*t+offset)+.094*cos(9*a+offset+2.4*t)+.061*cos(17*a+offset-.97*t);
      const base=1.04-.399*t-.183*t**5-.138*t**16;
      let ledge=0;
      for(const [level,step] of ledges)ledge+=step*(.5-smooth((t-level-.017*ripple)*62));
      const size=max(.055,base*(1+scallop+.51*ripple)+.048*strata+.084*(rng()-.5)+ledge);
      const dx=r*(c*size+lean*t+.055*sin(t*4+offset));
      const dz=depth*(s*size+tilt*t+.088*cos(5*t+offset));
      const dy=h*(t+(.01+.013*t**8)*cos(3*a+offset)+.017*ripple+.01*(rng()-.5));
      const point=vec(dx,dy,dz);
      m.vertices.push(point);
      if(j) {
        const b=j*sides+i,d=j*sides+(i+1)%sides;
        quad(m,b-sides,b,d,d-sides);
      }
      const top=t>.95, shelf=ledges.some(([level])=>abs(level-t)<.019);
      if(density>0 && t>.24 && rng()<density*(top?.29:shelf?.099:.014)){
        const k=floor(rng()*colors.length),width=(.31+rng()*.83)*min(1.52,r*.123);
        copse(groves[k],rng,...point,width,9);
      }
    }
    const k=rows*sides,cap=m.vertices.length;
    m.vertices.push(vec(r*lean,h*1.012,depth*tilt));
    for(let i=0;i<sides;i++)m.triangles.push([cap,k+(i+1)%sides,k+i]);
    const p=[x,y,z],name=id+'Crag'+n;
    put(nodes,meshes,name,m,l.material,p);
    for(const [k,trees] of groves.entries())if(trees.vertices.length)put(nodes,meshes,name+'Tuft'+k,trees,colors[k],p);
  }
  return {nodes:[group(id,[0,0,0],nodes)],meshes};
}

// Water is parameterised by horizontal distance and flight time. Neighbouring
// filaments share the same lip profile, then separate under gravity and drag.
function torrents({rng},l) {
  const nodes=[],meshes={},particles=[],field=table(rng);
  const speed=bounded(l.speed??1,0.1,5,'torrent.speed');
  const list=sites(l,12);
  const jets=l.jets??[];
  if(!Array.isArray(jets)||jets.length>16||jets.some(a=>!Array.isArray(a)||a.length!==4||
     !a.every(Number.isFinite)||!Number.isInteger(a[0])||!list[a[0]]||abs(a[1])>list[a[0]][3]/2||
     a[2]<=0||a[2]>list[a[0]][3]||a[3]<=0||a[3]>2))throw Error('Invalid torrent.jets');
  for(const [index,[x,y,z,width,drop,reach,lip=1.85,spray=1]] of list.entries()){
    if(!xyz([x,y,z])||![width,drop,reach].every(v=>Number.isFinite(v)&&v>0))throw Error('Invalid torrent '+index);
    bounded(lip,0,reach*.78,'torrent.lip');
    bounded(spray,0,1,'torrent.spray');
    const fall=sqrt(drop/4.905),v=(reach-lip)/fall,main=mesh(true),foam=mesh(true);
    const cols=min(191,max(48,Math.ceil(width*32))),rows=65;
    const position=(u,t,offset)=>{
      const w=u*width, a=field(w*1.48,index*7),b=field(w*6.1,index+5);
      const c=field(w*12.3,index*5.1+3.8*t);
      const chop=field(index+2.2*w+t*1.85,13*t);
      const dx=w*(1+.078*t)+t*(.092*sin(w*2.6+t*5.4)+.087*c+.15*chop);
      const dy=.107*a+.054*b+.04*c+.033*sin(w*11+6*t)-drop*max(0,t)**2;
      const eddy=field(w*3.65+index,t*15);
      const dz=lip+.214*a+.089*b+.059*c+(reach-lip)*t*(1+.153*a+.063*b+.061*c+.095*eddy-.05*t)+offset;
      return vec(dx,dy,dz);
    };
    const t0=-lip/(reach-lip);
    for(let i=0;i<=cols;i++){
      const u=i/cols-.5;
      for(let j=0;j<=rows;j++){
        const t=mix(t0,1.064,j/rows),k=main.vertices.length;
        main.vertices.push(position(u,t,0));
        main.uv.push(vec(u*width+index*11,t*fall/speed));
        if(i&&j)quad(main,k-rows-2,k-1,k,k-rows-1);
      }
    }
    for(let i=0;i<cols*.69;i++) {
      const u=rng()-.5, w=(.011+.082*rng()**2)/width;
      const start=-rng()*.24,end=.17+.53*rng(),lead=.09+rng()*.31;
      const seed=rng()*32;
      for(let j=0;j<=19;j++) {
        const t=mix(start,end,j/19),drift=.021*sin(j*.65+seed)*t,spread=w*(.02+sin(PI*j/19)**.57)*(.39+1.12*rng());
        for(const side of [-1,1]){
          const off=u+drift+side*spread;
          foam.vertices.push(position(off,t,max(0,t)*lead+0.067));
          foam.uv.push(vec(off*width+seed,t*fall/speed));
        }
        const k=foam.vertices.length-2;
        if(j)quad(foam,k-2,k-1,k+1,k);
      }
    }
    const name=l.id+'Drop'+index;
    put(nodes,meshes,name,main,l.material,[x,y,z]);
    put(nodes,meshes,name+'Spray',foam,l.lace,[x,y,z]);
    if(!spray)continue;
    const box=size=>({kind:'box',size});
    const whiten=[[.8,.92,1],[.945,.976,1]];
    const count=Math.ceil(min(4200,width*592)*spray);
    for(const [i,dx,size,factor] of jets)if(index===i){
      const n=Math.ceil(492*spray);
      particles.push({position:[x+dx,y+.03,z+lip+.32],shape:box([size,.29,.76]),count:n,
        rate:n*speed/fall,start:-24,lifetime:[.67*fall/speed,1.12*fall/speed],
        gravity:[0,-9.81*speed**2,0],velocity:[.026*speed,.16*speed,v*factor*speed],
        velocity_spread:[.38*speed,.63*speed,.68*speed],size:[.041,.157],streak:.024/sqrt(speed),
        color:whiten,opacity:[.47,.29],emission:1.26,soft_depth:.19,texture:.86});
    }
    particles.push({position:[x,y+.12,z+lip+.19],shape:box([width,.16,.44]),
      count,rate:count*speed/(fall*1.14),start:-24,lifetime:[fall*.64/speed,fall*1.1/speed],
      velocity:[0,.16*speed,(v+.32)*speed],velocity_spread:[.48*speed,.65*speed,1.05*speed],
      gravity:[0,-9.81*speed**2,0],size:[.013,.048],streak:.036/speed**.5,opacity:[.77,.155],color:whiten,emission:1.37});
    particles.push({position:[x,y+.12,z+lip+.55],shape:box([width,.12,.54]),count:305,
      rate:272,start:-3,lifetime:[.56,1.1],velocity:[0,.83,v*.65],
      velocity_spread:[.55,1.41,.93],gravity:[0,-9.81,0],size:[.06,.22],opacity:[.59,0],soft_depth:.093,
      texture:.92,color:whiten,emission:1.68});
    particles.push({position:[x,y-drop+.17,z+reach],shape:box([width*1.06,.49,2.1]),
      count:184,rate:35,start:-9,lifetime:[2.35,5.01],velocity:[.34,1.87,1.08],
      velocity_spread:[1.43,1.2,1.2],wind:[1.2,.59,.42],drag:.66,size:[.33,2.11],
      opacity:[.47,0],texture:.99,soft_depth:.88,color:whiten,emission:1.32});
    particles.push({position:[x,y-drop*.77,z+reach*.92+.41],shape:box([width*.94,drop*.32,.61]),
      count:106,rate:63,start:-4,lifetime:[.73,1.61],velocity:[.21,-2.62,1.29],
      velocity_spread:[.97,2.2,.74],size:[.17,1.05],opacity:[.33,0],texture:.91,
      soft_depth:.29,color:whiten,emission:1.41});
  }
  for(const p of particles)p.node='/'+l.id;
  return {meshes,nodes:[group(l.id,l.position??[0,0,0],nodes,l.rotation)],particles};
}

// A bent lanceolate leaf. Separate left and right edges curl along the rib.
function blade(m,rng,p,a,length,width,rise,droop,roll,segments){
  const c=cos(a),s=sin(a),phase=rng()*6,twist=rng()-.5;
  for(let j=0;j<=segments;j++){
    const t=j/segments;
    const half=width*(.012+sin(PI*t**.85)**.76)*(1+.08*sin(t*17+phase));
    const w=roll+.53*t*twist+.092*sin(t*9+phase);
    const dx=length*t,dy=length*(rise*t-droop*t*t),dv=.12*length*twist*t*t;
    for(const side of [-1,0,1]) {
      const edge=half*side,across=dv+edge*cos(w);
      m.vertices.push(vec(p[0]+dx*c-s*across,p[1]+dy+sin(w)*edge-abs(edge)*.24,p[2]+dx*s+c*across));
      m.uv.push([.5+side*.5,round(t)]);
    }
    const k=m.vertices.length-3;
    if(j)for(let i=k;i<k+2;i++)quad(m,i-3,i-2,i+1,i);
  }
}
// Small triangular tubes keep the leaves joined to their stalks from any angle.
function stem(m,p,q,radius,end=radius*.8){
  const [x,y,z]=q.map((v,i)=>v-p[i]),length=hypot(x,y,z);
  if(length<.0001)return;
  const h=hypot(x,z),u=h?z/h:1,v=h?-x/h:0,b=m.vertices.length;
  for(const [pos,r] of [[p,radius],[q,end]])for(let i=0;i<3;i++){
    const a=i*2*PI/3,c=r*cos(a),s=r*sin(a)/length;
    m.vertices.push(vec(pos[0]+u*c+y*v*s,pos[1]+h*s,pos[2]+v*c-y*u*s));
    m.uv.push([0,0]);
  }
  for(let i=0;i<3;i++){
    const t=b+i,k=b+(i+1)%3;
    quad(m,t,k,k+3,t+3);
  }
}
function understory({rng},l) {
  const id=l.id,nodes=[],meshes={},colors=palette(l);
  const count=integer(l.blades??19,4,78,'understory.blades');
  const steps=integer(l.segments??7,2,18,'understory.segments');
  const form=l.form??'rosette';
  if(!['rosette','hanging','sprig','fern','heliconia'].includes(form))throw Error('Invalid understory.form');
  const groups=sites(l,320),types=min(groups.length,7);
  for(let i=0;i<types;i++){
    const m=mesh(true);
    for(let j=0;j<count;j++) {
      const angle=j*2.39996+rng()*.64, k=j/count;
      const len=.55+.51*rng(),curl=rng()-.5, t=rng();
      if(form==='heliconia'){
        const h=.4+.59*k;
        const root=[.09*h*h,h,0],next=h+.59/count;
        stem(m,j?root:[0,0,0],[.09*next*next,next,0],.022-.012*k);
        const side=j%2?PI:0;
        blade(m,rng,root,side+.57*curl,.34*(1-.7*k)+.053*t,.135-.069*k,
          .26+.55*k,-.32-.86*k,(j%2?-1:1)*(.62+.23*t),steps);
      }else if(form==='hanging') {
        const at=f=>[.105*sin(7*f),-f*2.62,.1*cos(6*f)];
        stem(m,at(k),at((j+1)/count),.022-.014*k);
        blade(m,rng,at(k),angle,(.18+.16*t)*(1-.5*k),
          .119*(1-.6*k),-.24-.6*t,.51+t,1.42*curl,steps);
      }else if(form==='sprig') {
        const r=.68*sqrt(t);
        const root=[r*cos(angle),.46-.96*r*r+.27*rng(),r*sin(angle)];
        stem(m,[0,-.09,0],root,.012,.004);
        blade(m,rng,root,angle+curl,
           .165+.28*rng(),.045+.074*rng(),.55+.84*rng(),.55+.72*rng(),1.61*curl,steps);
      }else if(form==='fern'){
        const a=(j%5)*1.2566,q=(floor(j/5)+1)/(Math.ceil(count/5)+1);
        const at=f=>[.91*f*cos(a),f*(1.13-.93*f),.91*f*sin(a)];
        const root=at(q);
        stem(m,at(floor(j/5)/(Math.ceil(count/5)+1)),root,.012-.008*q);
        for(const sign of [-1,1])blade(m,rng,root,a+sign*(1.18-.74*q),.26*sin(q*PI)**.62+.03,
          .032+.02*t,.33-.32*q,.32+.51*q,.33*sign,steps);
      }else {
        blade(m,rng,[0,0,0],angle,len*(.77+.54*k),.098+.108*t,1.63-.96*k+.48*t,
          .61+.52*k,1.32*curl,steps);
      }
    }
    meshes[id+'Leaf'+i]=m;
  }
  let total=0;
  for(const [x,y,z,w,depth,size,n] of groups) {
    if(!xyz([x,y,z])||![w,depth,size].every(Number.isFinite)||w<0||depth<0||size<=0)throw Error('Invalid plant bed');
    total+=integer(n,1,350,'understory.count');
    if(total>1900)throw Error('Too many plants');
    for(let j=0;j<n;j++){
      const k=nodes.length,r=size*(.62+.76*rng());
      const p=vec(x+w*(rng()-.5),y+(rng()-.5)*size*.21,z+depth*(rng()-.5));
      const color=colors[floor(rng()*colors.length)];
      const bearing=round(rng()*360);
      const yaw=l.bearing===undefined?bearing:bounded(l.bearing,-360,360,'understory.bearing');
      nodes.push(node('b'+k,color,p,{mesh:id+'Leaf'+k%types},[0,yaw,0],vec(r,r*(.74+.53*rng()),r)));
    }
  }
  return {nodes:[group(id,[0,0,0],nodes)],meshes};
}

// Low, broken horizontal ledges with a stepped profile and fluted faces.
function outcrops({rng},l){
  const nodes=[],meshes={},colors=palette(l);
  const field=table(rng);
  for(let i=0;i<9;i++) {
    const m=mesh(),sides=18,rows=11;
    const shear=.36*(rng()-.5),pitch=.27*(rng()-.5);
    for(let j=0;j<=rows;j++)for(let u=0;u<sides;u++){
      const t=j/rows,a=u/sides*PI*2,c=cos(a),s=sin(a);
      const flake=field(i*8+c*2,s*2+.47*t);
      const size=(1+.31*flake+.205*(rng()-.5)+.046*sin(15*t+i))*(1-.3*t**7-.16*(1-t)**9);
      const k=m.vertices.length,d=j*sides+(u+1)%sides;
      m.vertices.push(vec(c*size+shear*t,t-.48+.32*pitch*c+.058*flake+.056*(rng()-.5),s*size));
      if(j)quad(m,k-sides,k,d,d-sides);
    }
    const b=rows*sides;
    m.vertices.push([0,.56,0],[0,-.53,0]);
    for(let j=0;j<sides;j++){
      m.triangles.push([b+sides,b+(j+1)%sides,b+j],[b+sides+1,j,(j+1)%sides]);
    }
    meshes[l.id+'Bed'+i]=m;
  }
  for(const [n,[x,y,z,w,h,d,count]] of sites(l,128).entries()){
    if(!xyz([x,y,z])||![w,h,d].every(k=>Number.isFinite(k)&&k>0))throw Error('Invalid ledge '+n);
    integer(count,1,180,'ledge.count');
    if(nodes.length+count>1600)throw Error('Too many rocks');
    for(let j=0;j<count;j++){
      const k=nodes.length,t=rng();
      const size=.45+.72*rng();
      const pos=vec(x+w*(rng()-.5),y+h*(t-.5),z+.71*d*rng());
      nodes.push(node('c'+k,colors[floor(rng()*colors.length)],pos,{mesh:l.id+'Bed'+k%9},
        vec(7*(rng()-.5),19*(rng()-.5),10*(rng()-.5)),vec(d*size*(.65+rng()*.73),min(3.1,h)*(.28+rng()*.77),d*size)));
    }
  }
  return {meshes,nodes:[group(l.id,[0,0,0],nodes)]};
}
export const biomes={massifs:{generate:massifs},torrents:{generate:torrents},
  understory:{generate:understory},outcrops:{generate:outcrops},canopies:{generate:canopies}};

// Clumps of small shiny leaves at the tips of rising branches.
// Each tree has its own profile, built around its root in local coordinates.
function canopies({rng},l){
  const colors=palette(l),nodes=[],meshes={};
  const count=integer(l.clusters??80,8,150,'canopies.clusters');
  const leaves=integer(l.leaves??24,6,42,'canopies.leaves');
  for(const [index,[x,y,z,r,h,d]] of sites(l,24).entries()){
    if(!xyz([x,y,z])||![r,h,d].every(k=>Number.isFinite(k)&&k>0))throw Error('Invalid tree '+index);
    const wood=mesh(true),crown=colors.map(()=>mesh(true)),name=l.id+'Tree'+index;
    const trunk=[.091*r,h*.46,-.082*d],p=[x,y,z];
    stem(wood,[0,-.1*h,0],trunk,r*.076,r*.042);
    const limbs=[];
    for(let j=0;j<11;j++){
      const a=j*2.39996,t=.36+.55*rng();
      const q=[r*cos(a)*t,h*(.9-.22*t*t+.085*(rng()-.5)),d*sin(a)*t];
      const mid=[q[0]*.72,h*.54,q[2]*.72];
      stem(wood,trunk,mid,.041*r,.026*r);
      stem(wood,mid,q,.028*r,.013*r);
      limbs.push(q);
    }
    for(let k=0;k<count;k++){
      const a=k*2.39996,t=sqrt(rng()),u=t*cos(a),v=t*sin(a),w=min(r,d);
      const root=[r*u,h*(.946-.204*t**2+.093*(rng()-.5))+.16*w*sin(a*3)*t,d*v];
      const dist=q=>hypot(...q.map((c,i)=>c-root[i]));
      const limb=limbs.reduce((best,q)=>dist(q)<dist(best)?q:best);
      stem(wood,limb,root,.013*r,.005*r);
      const size=w*(.161+.171*rng());
      const m=crown[floor(rng()*colors.length)];
      for(let j=0;j<leaves;j++){
        const angle=j*2.39996+a,reach=sqrt(rng()),k=size*reach*.86;
        const tip=[root[0]+k*cos(angle),root[1]+size*(.77-.66*reach**2+.29*rng()),root[2]+k*sin(angle)];
        stem(m,root,tip,.012*size,.008*size);
        blade(m,rng,tip,angle+.44*(rng()-.5),size*(.26+.42*rng()),size*(.105+.103*rng()),
          .53+.75*rng(),.73+.7*rng(),rng()-.5,3);
      }
    }
    put(nodes,meshes,name,wood,l.material,p);
    for(const [k,m] of crown.entries())if(m.vertices.length)put(nodes,meshes,name+'Twig'+k,m,colors[k],p);
  }
  return {meshes,nodes:[group(l.id,[0,0,0],nodes)]};
}
