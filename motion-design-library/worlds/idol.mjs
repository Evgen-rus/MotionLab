import {node,group,round,bounded} from './world.mjs';
import {stoneMap} from './stone.mjs';

const {PI,sin,cos,abs,exp,max,min,sqrt}=Math;
const vec=(...p)=>p.map(round);
const clamp=x=>max(0,min(1,x));
const sq=x=>x*x;
const bell=(x,y)=>exp(-x*x-y*y);
const smooth=t=>clamp(t)**2*(3-2*clamp(t));
const mesh=()=>({version:1,vertices:[],triangles:[],uv:[]});

function strip(m,rows,cols,sample,reverse=false) {
  const first=m.vertices.length;
  for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++) {
    const [p,uv]=sample(i/cols,j/rows);
    m.vertices.push(p.map(round));
    m.uv.push(uv.map(v=>Math.round(v*1e6)/1e6));
    if(i<cols && j<rows) {
      const a=first+j*(cols+1)+i, b=a+cols+1;
      if(reverse) m.triangles.push([a,b,a+1],[b,b+1,a+1]);
      else m.triangles.push([a,a+1,b],[b,a+1,b+1]);
    }
  }
}

// Horizontal rings specify the jaw, temples and cranium independently of the
// carved front. Cubic interpolation preserves a continuous cheek silhouette.
const sections=[
  [-1.49,.12,.64,.51],[-1.435,.46,.97,.22],[-1.34,.68,1.16,-.21],
  [-1.21,.849,1.245,-.55],[-1.05,.96,1.26,-.83],[-.83,1.062,1.266,-1.02],
  [-.61,1.166,1.287,-1.174],[-.39,1.25,1.283,-1.262],[-.16,1.32,1.252,-1.32],
  [.12,1.344,1.221,-1.35],[.37,1.316,1.2,-1.348],[.64,1.292,1.24,-1.32],
  [.89,1.308,1.221,-1.3],[1.19,1.28,1.18,-1.245],[1.52,1.123,1.014,-1.15],
  [1.75,.83,.825,-.89],[1.96,.44,.404,-.49],[2.04,.024,.022,-.08]];
function profile(y) {
  let i=0;
  while(i<sections.length-2&&sections[i+1][0]<y) i++;
  const [a,b,c,d]=[-1,0,1,2].map(n=>sections[max(0,min(i+n,sections.length-1))]);
  const h=c[0]-b[0],t=clamp((y-b[0])/h);
  return [1,2,3].map(k=>{
    const l=h*(c[k]-a[k])/(c[0]-a[0]), r=h*(d[k]-b[k])/(d[0]-b[0]);
    return b[k]+t*(l+t*(3*(c[k]-b[k])-2*l-r+t*(l+r-2*(c[k]-b[k]))));
  });
}

function eyelid(x) {
  const q=(x-.527)/.339;
  return .204+.032*q+.04*q*q;
}
function smile(x) {
  return -.653+.048*sq(x/.426)+.011*exp(-sq((x-.115)/.08))-.004*exp(-sq(x/.06));
}
function features(x,y) {
  const d=abs(x),q=(d-.527)/.339, eye=y-eyelid(d), lip=y-smile(d);
  const end=smooth((1.164-abs(q))/.58), taper=smooth((.998-abs(q))/.482), mouth=smooth((.445-d)/.168);
  const brow=.57+.105*(1-q*q)+.029*q;
  const arch=smooth((1.58-abs(q))/.62);
  const lidHeight=.196*sqrt(max(.04,1-.902*q*q));
  const jaw=.139*bell((d-.673)/.474,(y+.094)/.405)
    +.095*bell(d/.51,(y+1.122)/.185)-.039*bell(d/.372,(y+.865)/.087);
  const orbit=-.155*bell(q*.76,(y-.38)/.274)
    +arch*(.097*exp(-sq((y-brow)/.106))-.04*exp(-sq((y-brow+.111)/.084)))
    +end*(.159*exp(-sq((eye-.113)/lidHeight))+.01*exp(-sq((eye-.045)/.064))
      -.046*taper*exp(-sq(eye/.022))+.019*exp(-sq((eye+.053)/.06))
      -.015*exp(-sq((eye+.124)/.068)));
  // Union of round volumes. An additive ridge here gives a pinched tip.
  const union=(a,b,k)=>max(a,b)+.25*k*sq(max(0,1-abs(a-b)/k));
  const dome=(x,y)=>{const n=1-sq(x)-sq(y);return n>.16?sqrt(n):.2+n*1.25;};
  const bridge=(.256+.145*smooth((.44-y)/.72))*exp(-sq(x/.199))
    *smooth((y+.415)/.161)*smooth((.87-y)/.7);
  const tip=.283+.221*dome(x/.193,(y+.181)/.153);
  const ala=.101+.193*dome((d-.219)/.131,(y+.238)/.128);
  const hole=(y+.321-.015*((d-.17)/.083));
  const nose=union(union(bridge,tip,.105),ala,.062)
    -.112*bell((d-.171)/.074,hole/.044)
    -.03*bell((d-.347)/.055,(y+.256)/.106)
    +.018*bell(x/.063,(y+.35)/.069);
  const muzzle=.072*bell(d/.491,(y+.539)/.289)
    +.018*bell((d-.069)/.052,(y+.431)/.112);
  const lips=mouth*(.107*exp(-sq((lip-.054)/.071))+.131*exp(-sq((lip+.089)/.076))
    -.07*exp(-sq(lip/.022)))-.038*bell((d-.407)/.063,(y+.609)/.064);
  // Pull the tip and upper lid over their incised undersides.
  const fold=-.01*bell(x/.172,(y+.271)/.103)-.008*end*exp(-sq((eye-.043)/.046));
  return [jaw+orbit+nose+muzzle+lips,fold];
}

function surface(angle,y,section) {
  const [width,front,back]=section, x=width*sin(angle);
  const face=cos(angle), weight=smooth(face/.53);
  const [relief,fold]=weight>0?features(x,y):[0,0];
  const z=(front+back)*.5+(front-back)*.5*face+weight*relief;
  // Subtle tool marks break up highlights without erasing the cuts.
  const grain=.0019*sin(x*18+sin(y*24+z*8))*sin(y*18+z*23)+.0006*sin(93*x+21*y)*cos(63*y);
  return [x+grain*sin(angle),y+weight*fold,z+grain*face];
}
function head(resolution) {
  const m=mesh(),cols=2*resolution;
  const ys=Array.from({length:resolution+1},(_,i)=>-1.49+3.53*i/resolution);
  // Concentrate loops around the nostrils, lips and closed eyelids.
  for(const [start,end] of [[-.774,-.436],[-.352,-.103],[.142,.427]]) {
    for(let i=0;i<resolution/3;i++) ys.push(start+(end-start)*3*i/resolution);
  }
  ys.sort((a,b)=>a-b);
  const levels=ys.filter((y,i)=>i===0||y-ys[i-1]>.001);
  const sectionsByRow=levels.map(profile);
  strip(m,levels.length-1,cols,(u,v)=>{
    const row=Math.round(v*(levels.length-1)),y=levels[row],a=2*u-1;
    const angle=PI*(.342*a+.658*a**3);
    return [surface(angle,y,sectionsByRow[row]),[.5+angle/(2*PI),(y+1.52)/3.59]];
  });
  const top=(levels.length-1)*(cols+1);
  for(let i=1;i<cols-1;i++) m.triangles.push([0,i+1,i],[top,top+i,top+i+1]);
  return m;
}

function recesses() {
  const m=mesh();
  for(const sign of [-1,1]) for(const eye of [true,false]) {
    strip(m,4,68,(u,v)=>{
      const x=sign*(eye?.207+.639*u:.411*u);
      const y=(eye?eyelid(abs(x)):smile(abs(x)))+(v-.5)*(eye?.021:.019)*
        (eye?.007+sin(PI*u)**.89:1-.985*u**4);
      const section=profile(y), angle=Math.asin(x/section[0]);
      const p=surface(angle,y,section);
      p[2]+=(eye?.032*smooth(sin(PI*u)*2.16):.027*(1-u**4))+.008*sin(PI*v);
      return [p,[u,v]];
    },sign<0);
  }
  for(const s of [-1,1]) strip(m,10,32,(u,v)=>{
    const q=2*u-1, x=s*(.16+.071*q);
    const y=-.324+.012*q+.014*(1-q*q)+(v-.5)*.036*sqrt(max(.001,1-q*q));
    const section=profile(y), angle=Math.asin(x/section[0]);
    const p=surface(angle,y,section);
    p[2]+=.047;
    return [p,[u,v]];
  },s<0);
  return m;
}

function lathe(profile,n=96) {
  const m=mesh();
  strip(m,profile.length-1,n,(u,v)=>{
    const [y,r]=profile[Math.round(v*(profile.length-1))];
    const a=2*PI*(u-.5);
    return [[r*sin(a),y,r*cos(a)],[u,v*.31+.07]];
  });
  return m;
}

// Each plane gets its own vertices so the facets catch light independently.
function jewel(profile) {
  const m=mesh();
  const point=([z,r],i)=>[r*cos(PI*i/2),r*sin(PI*i/2),z];
  for(let j=1;j<profile.length;j++) for(let i=0;i<4;i++) {
    strip(m,1,1,(u,v)=>{
      const p=point(profile[j-1+v],i+u);
      return [p,[.5+p[0],.5+p[1]]];
    });
  }
  for(const end of [0,profile.length-1]) {
    const ids=[0,1,2,3].map(i=>{
      const p=point(profile[end],end?i:-i);
      m.uv.push([.5+p[0],.5+p[1]]);
      return m.vertices.push(p.map(round))-1;
    });
    m.triangles.push(ids.slice(0,3),[ids[2],ids[3],ids[0]]);
  }
  return m;
}

function auricle() {
  const m=mesh();
  // Carved helix surrounding the hollow above the ear plug.
  strip(m,28,52,(u,v)=>{
    const a=u*2*PI, r=.001+.999*v;
    const x=r*cos(a),y=r*sin(a);
    const z=.242+.115*bell((r-.805)/.173,0)-.137*bell((x-.11)/.46,(y-.2)/.52)
      +.058*bell((r-.51)/.12,(x+.38)/.55)-.2*r**14;
    return [[x*(.379+y*.094),y*.607,z],[.20+.052*x,.58+.149*y]];
  },true);
  return m;
}

function torus(radius,tube) {
  return lathe(Array.from({length:13},(_,i)=>{
    const a=2*PI*i/12;
    return [tube*sin(a),radius+tube*cos(a)];
  }));
}

// Surface coordinates keep moss attached when the head turns or changes LOD.
function lichen(rng,density) {
  const m=mesh();
  function tuft([x,y,z],w) {
    const top=m.vertices.length;
    m.vertices.push(vec(x,y+w,z));
    m.uv.push([.5,1]);
    const aspect=.43+.46*rng(), tilt=rng()*PI;
    for(let i=0;i<5;i++) {
      const a=2*PI*i/5+tilt, r=w*(.75+.65*rng());
      m.vertices.push(vec(x+r*cos(a),y-r*.14,z+aspect*r*sin(a)));
      m.uv.push([i/5,.5]);
      const b=top+1+i,c=top+1+(i+1)%5;
      m.triangles.push([top,c,b],[top+6,b,c]);
    }
    m.vertices.push(vec(x,y-w*.88,z));
    m.uv.push([.5,0]);
  }
  const offset=()=>rng()+rng()+rng()-1.5;
  for(const s of [-1,1]) {
    for(const [a,y,dx,dy,n] of [[.91,.108,.19,.178,23],[.67,.002,.119,.066,7],
        [1.187,.682,.224,.223,18],[.563,.723,.188,.051,16],
        [1.784,.16,.168,.358,19],[2.69,-.045,.279,.462,22]]) {
      for(let i=0;i<n*density;i++) {
        const angle=s*(a+offset()*dx), h=y+dy*offset(), r=.01+.017*rng();
        for(let j=0;j<7;j++) {
          const t=h+offset()*r*1.62;
          const p=surface(angle+offset()*r*1.4,t,profile(t));
          tuft(p,r*(.226+.41*rng()));
        }
      }
    }
    for(let i=0;i<56*density;i++) {
      const a=s*(.46+2.646*rng()),r=.014+.027*rng();
      const [y,d]=i%3===0?[1.735,1.213]:i%3===1?[1.175,1.384]:[1.026,1.409];
      for(let j=0;j<9;j++) {
        const angle=a+offset()*r*1.98;
        const rad=d+.009*offset();
        tuft([sin(angle)*rad,y+offset()*r,cos(angle)*rad],r*(.205+.49*rng()));
      }
    }
  }
  return m;
}

export function idol({seed,rng},l) {
  const id=l.id, resolution=bounded(l.resolution,44,190,'idol.resolution');
  if(!Number.isInteger(resolution)) throw Error('Expected integer idol resolution');
  const meshes={},nodes=[];
  const add=(name,material,mesh,position=[0,0,0],rotation,scale)=>{
    meshes[id+name]=mesh;
    nodes.push(node(name,material,position,{mesh:id+name},rotation,scale));
  };
  const ring=(name,m,p,r,t,rot=[0,0,0])=>add(name,m,torus(r,t),p,rot);
  const details={};
  add('Face','granite',head(resolution));
  if(l.nearResolution!=null) {
    const near=bounded(l.nearResolution,resolution+1,190,'idol.nearResolution');
    if(!Number.isInteger(near)) throw Error('Expected integer near resolution');
    details[id+'Face']=head(near);
    nodes.at(-1).near_detail={source:'parts/'+id+'Face.near.json',distance:bounded(l.nearDistance,.01,1000,'idol.nearDistance')};
  }
  const moss=bounded(l.moss??0,0,2,'idol.moss');
  if(moss) add('Lichen','lichen',lichen(rng,moss));
  add('Creases','shadow',recesses());
  add('Neck','granite',lathe([[-2.8,1.28],[-2.5,1.14],[-2.34,.94],[-1.83,.856],[-1.36,.865],[-.86,.99]]),[0,0,-.12]);
  add('Diadem','granite',lathe([[.922,1.248],[.975,1.352],[1.01,1.406],[1.15,1.426],[1.188,1.38],
    [1.205,1.328],[1.513,1.313],[1.53,1.362],[1.577,1.387],[1.69,1.34],[1.727,1.244],[1.761,1.116]]));
  add('Cap','granite',lathe([[1.65,1.21],[1.758,1.128],[1.821,1.088],[1.88,.968],[1.94,.77],[2.035,.563],[2.1,.01]]));
  ring('seam','aged',[0,1.18,0],1.373,.023);
  ring('seamTop','aged',[0,1.541,0],1.342,.021);
  meshes[id+'Rim']=jewel([[-.08,.176],[.002,.213],[.044,.21],[.062,.193],[.062,.153],[.041,.139]]);
  meshes[id+'Inset']=jewel([[.018,.155],[.049,.149],[.086,.018]]);
  for(let i=1;i<20;i++) {
    const a=i*PI/10,p=vec(sin(a)*1.306,1.362,cos(a)*1.306),rot=[0,i*18,0];
    nodes.push(node('rim'+i,'aged',p,{mesh:id+'Rim'},rot));
    nodes.push(node('inset'+i,'slate',p,{mesh:id+'Inset'},rot));
  }
  const seat=[0,1.165,1.304];
  add('Mount','aged',jewel([[-.098,.311],[.118,.375],[.145,.361]]),seat);
  add('Bezel','gilt',jewel([[.06,.337],[.126,.381],[.184,.369],[.201,.345],[.201,.298],
    [.213,.291],[.208,.276],[.181,.246]]),seat);
  add('Socket','jade',jewel([[.151,.259],[.196,.253],[.211,.225]]),seat);
  add('Emerald','crystal',jewel([[.182,.23],[.208,.225],[.258,.155],[.281,.012]]),seat);
  meshes[id+'Ear']=auricle();
  meshes[id+'Disc']=lathe([[-.118,.32],[-.084,.417],[.066,.452],[.107,.425],[.115,.311],[.06,.269],[-.014,.255],[-.059,.136],[-.062,.001]],64);
  const disc=meshes[id+'Disc'];
  disc.uv=disc.vertices.map(([x,,z])=>vec(.282+x*.135,.419+z*.289));
  for(const s of [-1,1]) {
    nodes.push(node('ear'+s,'granite',[s*1.177,-.16,-.047],{mesh:id+'Ear'},[0,65*s,-8*s]));
    const rot=[90,60*s,0];
    nodes.push(node('disc'+s,'granite',[s*1.457,-.654,.18],{mesh:id+'Disc'},rot));
    ring('inlay'+s,'aged',[s*1.554,-.654,.236],.312,.038,rot);
    ring('trim'+s,'gilt',[s*1.567,-.654,.243],.286,.009,rot);
  }
  const components=l.component?{[l.component]:[group('carved',[0,2.79,0],nodes)]}:{};
  return {nodes:[group(id,l.position,nodes,l.rotation,l.scale)],components,meshes,details,
    textures:{[id+'Stone']:stoneMap(seed,id,l.textureWidth)}};
}
