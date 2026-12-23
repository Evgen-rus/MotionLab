import {box,node,group,instance,bounded} from './world.mjs';
import {ground,channel} from './landscape.mjs';
import {portrait,effigy} from './carving.mjs';

const sides=[-1,1];
const stone=(id,p,w,h,d,m='stone',b=0,r)=>box(id,m,p,[w,h,d],b,r);

const ring=(id,p,r,t,material,rot=[90,0,0])=>node(id,material,p,{geometry:{kind:'ring',radius:r,tube:t,segments:36,sides:6}},rot);
const cylinder=(id,p,r,h,top,m,n,rot)=>node(id,m,p,{geometry:{kind:'cylinder',height:h,radius:r,top_radius:top,segments:n,flat:true}},rot);
const blocks=(id,p,length,height,depth,columns,rows,rot)=>node(id,'stone',p,{geometry:{
  kind:'blocks_line',length,height,depth,columns,rows,gap:Math.min(.04,height/rows*.2),jitter:.055}},rot);
function worldPoint(l,p) {
  const [x,y,z]=p.map((v,i)=>v*(l.scale?.[i]??1));
  const [rx,ry,rz]=l.rotation??[0,0,0];
  if(rx || rz) throw Error(l.id+' supports upright placement with yaw only');
  const a=ry*Math.PI/180;
  return [x*Math.cos(a)+z*Math.sin(a),y,z*Math.cos(a)-x*Math.sin(a)].map((v,i)=>v+l.position[i]);
}
function pillar() {
  const a=[cylinder('shaft',[0,3,0],.64,5.1,.54,'stone',10)];
  for(const [i,y] of [0,.28,.59,4.93,5.28,5.61].entries()) {
    const w=[1.93,1.66,1.44,1.36,1.71,1.98][i];
    a.push(stone('band'+i,[0,y+.19,0],w,.38,w,i%3===1?'basalt':'trim',.042));
  }
  for(const s of sides) {
    a.push(stone('inlay'+s,[0,3,s*.59],.31,3.54,.13,'basalt',.024));
    a.push(stone('seal'+s,[0,3.52,s*.72],.56,.56,.14,'bronze',.04,[0,0,45]));
  }
  return a;
}
function standard() {
  const a=[stone('silk',[0,-2.16,0],1.67,4.26,.074,'red'),
    ring('sun',[0,-2,.07],.42,.054,'bronze')];
  for(const s of sides) a.push(stone('hem'+s,[s*.72,-2.16,.06],.049,4.27,.042,'bronze'));
  for(let i=0;i<12;i++) {
    const u=i*Math.PI/6;
    a.push(stone('line'+i,[.565*Math.sin(u),-2+.565*Math.cos(u),.09],.042,.17,.041,'bronze',0,[0,0,-i*30]));
  }
  return a;
}
function guardian() {
  const a=[stone('base',[0,.36,0],3.64,.77,3.24,'trim',.1),
    stone('neck',[0,1.32,0],2.96,1.24,2.77,'basalt',.26),
    stone('face',[0,2.83,.21],2.68,2.99,2.36,'stone',.59),
    stone('crown',[0,4.29,0],3.32,.56,2.89,'trim',.08),
    stone('cap',[0,4.83,0],2.61,.71,2.38,'basalt',.16),
    stone('gem',[0,4.18,1.56],.65,.65,.26,'bronze',.05,[0,0,45]),
    stone('nose',[0,2.84,1.54],.53,1.22,.64,'stone',.14,[12,0,0]),
    stone('mouth',[0,2.02,1.41],1.25,.25,.24,'trim',.075)];
  for(const s of sides) {
    a.push(stone('socket'+s,[s*.74,3.04,1.385],.89,.34,.16,'basalt',.065,[0,0,9*s]));
    a.push(stone('brow'+s,[s*.74,3.47,1.54],1.18,.34,.45,'trim',.09,[0,0,13*s]));
    a.push(stone('cheek'+s,[s*.88,2.56,1.34],.71,.55,.42,'stone',.15,[0,0,-18*s]));
    a.push(ring('ear'+s,[s*1.52,2.59,.66],.46,.125,'bronze'));
    a.push(stone('stripe'+s,[s*.75,4.8,1.17],.16,.64,.12,'trim'));
  }
  return a;
}
function statues({terrain:t},l) {
  const name=l.id+'Face';
  const meshes=l.resolution?{[name]:portrait(l.resolution)}:{};
  return {meshes,components:{[l.id]:l.resolution?effigy(name,l.material):guardian()},nodes:l.sites.map(([x,z,yaw,s],i)=>
    instance(l.id+i,l.id,[x,ground(t,x,z)-.23,z],[0,yaw,0],[s,s,s]))};
}
function pinnacle() {
  const parts=[];
  for(let j=0;j<5;j++) {
    const r=2.65-.425*j, y=3.1+j*.94;
    parts.push(stone('cell'+j,[0,y,0],r*2,.99,r*2,'stone'));
    parts.push(stone('frieze'+j,[0,y+.37,0],r*2+.33,.24,r*2+.33,'trim'));
    for(const s of sides) for(const t of sides) {
      parts.push(stone('scroll'+j+'a'+s+'b'+t,[r*s,y+.27,r*t],.51,1.24,.51,'stone',0,[0,45,0]));
    }
  }
  parts.push(stone('chamber',[0,1.27,0],4.85,3.1,4.85,'stone'));
  parts.push(cylinder('finial',[0,8.02,0],.68,1.82,.05,'bronze',8));
  for(const side of sides) {
    parts.push(stone('niche'+side,[0,1.33,side*2.435],1.42,2.64,.11,'obsidian'));
    parts.push(stone('crest'+side,[0,2.46,side*2.6],.96,.96,.16,'bronze',0,[0,0,45]));
    for(const s of sides) {
      parts.push(stone('column'+side+'s'+s,[s*1.07,1.35,side*2.55],.41,2.92,.49,'trim'));
      parts.push(stone('ridge'+side+'s'+s,[s*2.33,1.42,side*2.33],.61,3.2,.61,'basalt'));
    }
  }
  return parts;
}

function shrine({draft},l) {
  const N=bounded(l.terraces,2,7,'terraces'), H=bounded(l.rise,5,16,'rise');
  if(!Number.isInteger(N)) throw Error('Integer terraces required');
  const a=[], lamps=[],animation=[],particles=[];
  for(let i=0;i<N;i++) {
    const top=H*(i+1)/N, front=6+15*(N-i-1)/N, back=-18+i;
    const w=40-4*i;
    a.push(stone('tier'+i,[0,top-H/N/2-.3,(front+back)/2],w,H/N+.6,front-back,'basalt'));
    a.push(stone('rim'+i,[0,top-.25,(front+back)/2],w+.65,.5,front-back+.65,'trim'));
  }
  const steps=draft?12:36;
  for(let i=0;i<steps;i++) {
    const h=(i+1)*H/steps;
    a.push(stone('stair'+i,[0,h/2,22-(i+.5)*16/steps],7,h,16/steps,'trim'));
    if(!draft && l.inlay) {
      a.push(blocks('treads'+i,[0,h-.063,22-(i+.5)*16/steps],7,.105,16/steps+.067,4+i%2,1));
    }
  }
  for(const s of sides) {
    a.push(stone('rail'+s,[s*3.85,H/2+.24,14],.72,.67,Math.hypot(H,16)+.45,'stone',.03,[Math.atan(H/16)*180/Math.PI,0,0]));
    a.push(stone('side'+s,[s*8.15,H+3,-3],3.7,6,18,'stone'));
    a.push(stone('jamb'+s,[s*4.4,H+3,5],4,6,2,'stone'));
    a.push(stone('flank'+s,[s*11.25,H+2,-3],2.7,4,13,'basalt'));
  }
  a.push(stone('floor',[0,H-.15,-3],18,.32,19,'stone'));
  a.push(stone('back',[0,H+3,-11.5],14,6,1.3,'basalt'));
  a.push(stone('roof',[0,H+6.48,-3],21,1,19.5,'trim'));
  for(let i=0;i<5;i++) {
    a.push(stone('crown'+i,[0,H+7.82+1.65*i,-3],17-2.8*i,1.7,14-2.2*i,'stone'));
  }
  a.push(stone('altar',[0,H+.6,-6.8],3.4,1.2,2.4,'basalt'));

  const relic=[0,H+2.7,-6.8];
  if(draft) a.push(stone('relic',relic,1,1,1,'gold'));
  else {
    a.push(group('relic',relic,[
      cylinder('north',[0,.43,0],.527,.86,.025,'jade',6),
      cylinder('south',[0,-.43,0],.025,.86,.527,'jade',6),
      ring('belt',[0,0,0],.516,.044,'gold',[0,0,0]),
      ring('orbit',[0,0,0],.71,.031,'bronze',[65,27,19])
    ]));
  }

  const components={},meshes={};
  if(!draft) {
    const col=l.id+'Pillar', mask=l.guardianComponent??l.id+'Guardian', banner=l.id+'Sun';
    components[col]=pillar();
    if(!l.guardianComponent) {
      if(l.resolution) meshes[mask]=portrait(l.resolution);
      components[mask]=l.resolution?effigy(mask,l.material):guardian();
    }
    components[banner]=standard();
    const put=(id,type,x,y,z,s=1,yaw=0)=>a.push(instance(id,type,[x,y,z],[0,yaw,0],[s,s,s]));
    if(l.pinnacles) {
      const tower=l.id+'Tower';
      components[tower]=pinnacle();
      for(const [i,[x,y,z,scale]] of l.pinnacles.entries()) put('pinnacle'+i,tower,x,H+y,z,scale);
    }
    if(l.inlay) {
      for(let j=0;j<5;j++) {
        a.push(stone('beam'+j,[0,H+5.85,3.24-j*3.75],12.9,.43,.66,'basalt'));
        a.push(stone('edge'+j,[0,H+5.57,3.24-j*3.75],11.9,.14,.51,'bronze'));
      }
      for(const s of sides) {
        const wing=s*12.63;
        a.push(stone('gallery'+s,[wing,H+4.07,-3],1.29,.48,13.86,'trim'));
        for(let j=0;j<5;j++) {
          const z=2.28-2.64*j;
          a.push(stone('galleryPier'+s+'n'+j,[wing,H+1.93,z],.8,3.9,.74,'stone'));
          a.push(stone('galleryCap'+s+'n'+j,[wing,H+3.57,z],1.16,.49,1.31,'trim'));
          a.push(stone('medallion'+s+'n'+j,[wing+.47*s,H+2.41,z],.18,.48,.48,'bronze',0,[45,0,0]));
        }
        for(let j=0;j<4;j++) {
          const z=.96-2.64*j;
          a.push(stone('galleryShade'+s+'n'+j,[wing,H+1.96,z],.19,3.68,1.82,'obsidian'));
        }
        for(let j=0;j<4;j++) {
          const x=s*(1.07+2.56*j);
          a.push(stone('rearShaft'+s+'n'+j,[x,H+2.87,-12.26],.62,5.82,.82,'stone'));
          a.push(stone('rearCap'+s+'n'+j,[x,H+5.54,-12.34],1.15,.58,1.12,'trim'));
        }
        for(let j=0;j<3;j++) {
          const x=s*(8.32+j*2.55);
          a.push(stone('recess'+s+'b'+j,[x,H+2.83,6.04],1.24,4.64,.3,'obsidian'));
          put('pilaster'+s+'b'+j,col,x+.96*s,H,6.23,.93);
          a.push(stone('eaves'+s+'b'+j,[x,H+5.78,6.34],2.61,.69,2.27,'trim'));
        }
        for(let j=0;j<8;j++) {
          const x=s*(3.83+j*1.15);
          a.push(stone('key'+s+'b'+j,[x,H+6.32,7.29],.41,.41,.17,'bronze',0,[0,0,45]));
        }
      }
      for(let j=0;j<24;j++) {
        const u=j*Math.PI/12;
        a.push(stone('leaf'+j,[1.46*Math.sin(u),H+2.95+1.46*Math.cos(u),-10.11],
          .25,.25,.19,'bronze',0,[0,0,45-j*15]));
      }
    }
    for(let i=0;i<N;i++) {
      const top=H*(i+1)/N, front=6+15*(N-i-1)/N, back=-18+i, w=40-4*i;
      for(const s of sides) {
        const length=w*.5-4.1;
        a.push(blocks('masonry'+i+'s'+s,[s*(length/2+4.12),top-H/N,front+.12],length,H/N-.41,.42,Math.ceil(length/1.53),3));
        a.push(blocks('lateral'+i+'s'+s,[s*(w*.5+.1),top-H/N,(front+back)/2],front-back,H/N-.4,.4,14,3,[0,90,0]));
        for(let j=0;j<4;j++) a.push(stone('pier'+i+'s'+s+'b'+j,[s*(4.4+j*(length-.8)/3),top-H/N*.5,front+.41],.52,H/N,.52,'stone',.035));
      }
      a.push(blocks('north'+i,[0,top-H/N,back-.08],w,H/N-.4,.38,16,3));
    }
    for (const s of sides) {
      put('sentinel'+s,mask,s*8,H/N,15,1.22,-s*16);
      put('rearSentinel'+s,mask,s*7,H,-13.1,.78,s*156);
      put('flag'+s,banner,s*6.15,H+5.9,6.32,1);
      put('flagRear'+s,banner,s*4.25,H+5.9,-12.39,.95,180);
      put('gatepost'+s,col,s*3.07,H,6.05,1);
      for(let j=0;j<4;j++) {
        put('cloister'+s+'n'+j,col,s*10.54,H,-9+j*4.5,.99);
        put('nave'+s+'n'+j,col,s*4.78,H,-8.7+j*3.98,.986);
      }
      for(let j=0;j<6;j++) {
        const y=H*(j+.45)/6;
        a.push(stone('lion'+s+'p'+j,[s*3.91,y+.37,22-16*(j+.45)/6],.91,1.36,.9,'basalt',.06));
        a.push(stone('cap'+s+'p'+j,[s*3.91,y+1.12,22-16*(j+.45)/6],1.02,.23,1.01,'trim',.035));
      }
      for (const z of [-8,1,7.27]) {
        const x=s*(z===7.27?3.13:3.72);
        a.push(cylinder('cresset'+s+'z'+z,[x,H+.81,z],.32,1.61,.21,'basalt',8));
        a.push(cylinder('bowl'+s+'z'+z,[x,H+1.73,z],.17,.41,.53,'bronze',10));
        a.push(cylinder('fire'+s+'z'+z,[x,H+2.17,z],.25,.78,.02,'gold',7));
        const loc=[x,H+2.24,z];
        lamps.push({position:worldPoint(l,loc),radius:5.6,intensity:4.8,color:[1,.54,.19]});
        particles.push({node:'/'+l.id,position:loc,count:26,rate:24,start:-2,velocity:[0,.92,0],
          velocity_spread:[.23,.23,.22],size:[.12,.025],lifetime:[.38,.95],blend:'additive',emission:3,
          color:[[1,.56,.14],[1,.19,.015]],opacity:[.88,0]});
      }
    }
    for(let i=0;i<5;i++) {
      const w=17.7-2.8*i,d=14.75-2.2*i,y=H+8.54+1.65*i;
      a.push(stone('eave'+i,[0,y,-3],w,.42,d,'trim',.045));
      for(const s of sides) a.push(blocks('cornice'+s+'v'+i,[0,y-.95,-3+s*d*.48],w-.61,.78,.33,Math.ceil(w/1.2),1));
      for(let j=0;j<w-1;j+=1.46) a.push(stone('dentil'+i+'n'+j,[j-(w-1.42)*.5,y-.43,-3+d*.5],.55,.59,.65,'basalt',.04));
    }
    for(const s of sides) {
      for(let j=0;j<5;j++) a.push(stone('spire'+s+'i'+j,[s*2.35,H+15.2+.49*j,-3],1.35-j*.22,.54,1.33-j*.21,'trim',.032));
      for(let j=0;j<7;j++) a.push(stone('relief'+s+'i'+j,[s*(.65+j*1.35),H+6.32,6.96],.78,.78,.35,'stone',.05,[0,0,45]));
    }
    a.push(stone('threshold',[0,H+6.07,6.37],9.1,.49,2.4,'basalt',.055));
    a.push(stone('architrave',[0,H+6.79,6.57],10.7,.49,2.46,'trim',.068));
    a.push(ring('lintelSun',[0,H+6.46,7.87],.55,.115,'bronze'));
    for(let j=0;j<7;j++) a.push(blocks('tile'+j,[0,H+.019,-10.07+2.31*j],12,.075,2.29,6,1));
    for (let j=0;j<4;j++) a.push(stone('dais'+j,[0,H+.16+j*.22,-6.8],5.4-.58*j,.23,4.5-.55*j,'trim',.036));
    a.push(cylinder('plinth',[0,H+1.38,-6.8],1.26,.42,1.08,'bronze',12));
    a.push(cylinder('disc',[0,H+2.95,-10.57],2.96,.28,2.96,'obsidian',48,[90,0,0]));
    for (const [i,r] of [.81,1.21,2.24,2.59,2.89].entries()) a.push(ring('dial'+i,[0,H+2.95,-10.33],r,.065,i%2?'gold':'trim'));
    for(let j=0;j<32;j++) {
      const u=j*Math.PI/16,rad=j%4?1.83:1.75;
      a.push(stone('ray'+j,[rad*Math.sin(u),H+2.95+rad*Math.cos(u),-10.23],j%4?.1:.24,j%4?.51:.94,.16,'trim',.017,[0,0,-j*11.25]));
    }
    a.push(ring('aureole',[0,H+2.7,-6.82],1.01,.047,'gold'));
    a.push(ring('axis',[0,H+2.7,-6.82],1.21,.04,'bronze',[65,27,19]));
    animation.push({target:'/'+l.id+'/relic',property:'rotation',keys:Array.from({length:9},(_,i)=>({time:i*2,value:[0,45+i*56,0]}))});
    lamps.push({position:worldPoint(l,[-.5,H+2.75,-5.45]),color:[.13,.97,.85],radius:4.7,intensity:l.glow});
    lamps.push({position:worldPoint(l,[0,H+4.5,-1]),color:[.13,.53,.51],radius:7.4,intensity:2.7});
    particles.push({node:'/'+l.id,position:[0,H+2.7,-4.9],shape:{kind:'box',size:[8,5.6,10]},count:280,
      rate:39,lifetime:[4,7],start:-8,wind:[.2,.09,0],velocity_spread:[.11,.12,.08],drag:.4,
      size:[.016,.008],color:[[1,.86,.46],[1,.5,.14]],emission:2.5,blend:'additive',opacity:[.75,0]});
  }
  return {nodes:[group(l.id,l.position,a,l.rotation,l.scale)],meshes,components,point_lights:lamps,animation,particles};
}
function bridge({terrain:t,draft},l) {
  const a=[],z=channel(t,l.x),span=2*(t.halfWidth+t.bank+3),d=span/l.spans;
  bounded(l.spans,1,16,'bridge.spans');
  if(!Number.isInteger(l.spans)) throw Error('Integer spans required');
  const h=t.shelf+.25;
  a.push(stone('deck',[0,-.55,0],4.6,1.1,span,'stone'));
  for(let i=0;i<=l.spans;i++) {
    const zz=-span/2+d*i;
    a.push(stone('pier'+i,[0,-(h-t.bed)/2,zz],4.3,h-t.bed,1.7,'basalt'));
    if(i<l.spans) a.push(node('arch'+i,'trim',[-2,-d*.5-.7,zz+d/2],{geometry:{
      kind:'blocks_arc',radius:d*.5,depth:1,height:4,sweep_deg:180,columns:15,rows:1,facets:1,gap:.025}},[-90,-90,0]));
  }

  if(!draft) {
    for(const s of sides) {
      a.push(blocks('kerb'+s,[s*2.15,0,0],span,.49,.42,26,1,[0,90,0]));
      for(let j=0;j<=12;j++) {
        const zz=span*(j/12-.5);
        a.push(stone('pier'+s+'i'+j,[s*2.15,.42,zz],.76,1.08,.76,'basalt',.06));
        a.push(stone('rim'+s+'i'+j,[s*2.15,1.03,zz],.93,.26,.93,'trim',.04));
      }
    }
    a.push(blocks('paving',[0,.01,0],span,.071,4,36,1,[0,90,0]));
  }
  return {nodes:[group(l.id,[l.x,h,z],a)]};
}
function ruins({terrain:t,draft},l) {
  const parts=[];
  for(const s of sides) parts.push(stone('post'+s,[s*4,3.8,0],2.1,8,2.8));
  parts.push(stone('lintel',[0,8.35,0],11,1.45,3.45,'trim'));
  if(!draft) {
    for (const s of sides) {
      parts.push(instance('detail'+s,l.id+'Post',[s*4,0,1.06],undefined,[1.34,1.29,1.29]));
      parts.push(stone('corbel'+s,[s*3.23,7,0],1.61,1.67,2.7,'basalt',.09,[0,0,45]));
      parts.push(stone('seat'+s,[s*4,.44,0],3.72,1.66,4.14,'basalt',.12));
    }
    parts.push(blocks('tiles',[0,8.06,1.77],11.34,.73,.47,11,1));
    parts.push(stone('roof',[0,9.01,0],12.2,.53,4.25,'basalt',.06));
  }
  const nodes=l.sites.map(([x,z,yaw,scale],i)=>instance('gate'+i,l.id,[x,ground(t,x,z),z],[0,yaw,0],[scale,scale,scale]));
  return {components:{[l.id]:parts,[l.id+'Post']:pillar()},nodes};
}
export const masonry={
  shrine:{generate:shrine},bridge:{generate:bridge,depends:['terrain']},
  ruins:{generate:ruins,depends:['terrain']},statues:{generate:statues,depends:['terrain']}
};
