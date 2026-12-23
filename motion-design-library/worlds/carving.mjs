import {box, node, round, bounded} from './world.mjs';

const {abs,cos,sin,PI,exp}=Math;

// A closed bust. Spend most longitudinal samples on the face and fewer on the back.
export function portrait(resolution) {
  const rows=bounded(resolution,20,96,'portrait.resolution');
  if(!Number.isInteger(rows)) throw Error('Expected an integer portrait resolution');
  const sides=rows*2;
  const vertices=[], triangles=[];
  const bell=(x,y)=>exp(-x*x-y*y);
  for(let j=0;j<=rows;j++) {
    const y=2*j/rows-1;
    const jaw=1-.29*bell(0,(y+1.02)/.39)-.18*bell(0,(y-1)/.23);
    const width=jaw*Math.sqrt(1-.43*y*y);
    for(let i=0;i<sides;i++) {
      const u=(i-rows)/rows;
      const a=PI*(.39*u+.61*u**3);
      const x=sin(a)*width, d=abs(x), q=(d-.399)/.29;
      const eye=y-(.128+.055*q*q+.024*q);
      const lip=y-(-.407+.046*(x/.36)**2+.012*cos(x*22));
      const brow=.328+.073*sin(4.9*d);
      let z=cos(a)*(.93-.15*y*y);
      if(cos(a)>0) {
        const sculpt=
          .137*bell((d-.48)/.28,(y+.071)/.22) // cheeks
          -.142*bell(q*.82,(y-.18)/.15)
          +.155*bell(q*.78,(y-brow)/.084)
          +.103*bell(q,(eye-.05)/.067)
          -.071*bell(q,(eye+.005)/.025)
          +.226*bell(x/.14,(y-.054)/.32) // bridge and tip
          +.225*bell(x/.167,(y+.12)/.12)
          +.169*bell((d-.158)/.086,(y+.142)/.084)
          -.107*bell((d-.123)/.052,(y+.186)/.044)
          +.147*bell(x/.42,(y+.4)/.27)
          +.107*bell(x/.32,(lip-.044)/.046)
          +.12*bell(x/.31,(lip+.058)/.052)
          -.084*bell(x/.336,lip/.027)
          +.207*bell(x/.39,(y+.754)/.185);
        z+=sculpt*Math.min(1,cos(a)*4);
      }
      vertices.push([x*1.35,2.79+y*1.54,z*1.32].map(round));
      if(j<rows) {
        const k=j*sides+i, next=j*sides+(i+1)%sides;
        triangles.push([k,next,k+sides],[k+sides,next,next+sides]);
      }
    }
  }
  for(let i=1;i<sides-1;i++) {
    const end=rows*sides;
    triangles.push([0,i+1,i],[end,end+i,end+i+1]);
  }
  return {version:1,vertices,triangles};
}

export function effigy(mesh,material='stone') {
  const a=[box('base','basalt',[0,.28,0],[3.56,.64,3.21],.09),
    box('plinth','trim',[0,.64,0],[3.27,.17,2.98],.04),
    node('neck',material,[0,1.14,-.13],{geometry:{kind:'cylinder',height:1.35,radius:1.27,top_radius:.91,segments:14}}),
    node('portrait',material,[0,0,0],{mesh})];
  for(const [i,[height,radius,top,h,mat]] of [
    [3.87,1.36,1.45,.19,material],[4.16,1.39,1.31,.42,'basalt'],
    [4.4,1.43,1.39,.13,'trim'],[4.64,1.23,.97,.4,material],
    [4.92,.96,.71,.24,material],[5.12,.68,.32,.19,'trim']].entries()) {
    a.push(node('crown'+i,mat,[0,height,0],{geometry:{kind:'cylinder',radius,top_radius:top,height:h,segments:18}}));
  }
  for(let i=0;i<18;i++) {
    const angle=2*PI*i/18;
    a.push(box('tablet'+i,i%3?'stone':'trim',[1.37*sin(angle),4.16,1.37*cos(angle)],[.32,.32,.16],0,[0,i*20,45]));
  }
  for(const sign of [-1,1]) {
    a.push(box('ear'+sign,material,[sign*1.36,2.75,.06],[.35,.94,.47],.15,[6,0,sign*-8]));
    for(const [i,radius] of [.39,.245].entries()) {
      a.push(node('hoop'+sign+'r'+i,i?'bronze':'trim',[sign*1.48,2.22,.4],
        {geometry:{kind:'ring',radius,tube:i?.041:.084,segments:20,sides:5}},[90,sign*38,0]));
    }
  }
  a.push(box('diadem','bronze',[0,3.99,1.45],[.51,.51,.17],.04,[0,0,45]));
  a.push(box('jewel','basalt',[0,3.99,1.57],[.3,.3,.12],.03,[0,0,45]));
  return a;
}
