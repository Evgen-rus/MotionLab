import {deflateSync,crc32} from 'node:zlib';
import {bounded,random} from './world.mjs';

function integer(value) {
  const bytes=Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}
function chunk(name,bytes) {
  const body=Buffer.concat([Buffer.from(name),bytes]);
  return Buffer.concat([integer(bytes.length),body,integer(crc32(body))]);
}
function png(w,h,data) {
  const header=Buffer.concat([integer(w),integer(h),Buffer.from([8,2,0,0,0])]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(data,{level:3})),chunk('IEND',Buffer.alloc(0))]);
}

const {floor,min,max,abs}=Math;
const clamp=x=>max(0,min(1,x));
const mix=(a,b,x)=>a+(b-a)*x;
function field(rng) {
  const table=Float32Array.from({length:65536},rng);
  return (u,v,period)=>{
    const x=u*period,y=v*period;
    const i=floor(x),j=floor(y),f=x-i,g=y-j;
    const a=(i%period+period)%period, b=(a+1)%period;
    const row=(j*193)&65535;
    const t=f*f*(3-2*f);
    const r=mix(table[(row+a)&65535],table[(row+b)&65535],t);
    const s=mix(table[(row+193+a)&65535],table[(row+193+b)&65535],t);
    return mix(r,s,g*g*(3-2*g));
  };
}

// The colour field wraps around the head. Large stains break into lichen
// islands and mineral flecks as the sampling frequency increases.
export function stoneMap(seed,id,width) {
  bounded(width,256,3072,'stone.width');
  if(!Number.isInteger(width)||width%2) throw Error('Expected an even texture width');
  const height=width/2, data=Buffer.alloc(height*(1+width*3));
  const rng=random(seed,id), noise=field(rng);
  for(let y=0;y<height;y++) {
    let k=y*(1+width*3)+1;
    for(let x=0;x<width;x++) {
      const u=(x+.5)/width, v=(y+.5)/width*1.16;
      const warp=noise(u,v,16)-.5;
      const fine=noise(u,v,119)-.5;
      const a=u+.024*warp+.0025*fine, b=v+.018*warp-.004*fine;
      const large=noise(a,b,8), medium=noise(a,b,33), sand=noise(a,b,273);
      const micro=noise(u,v,861), grain=rng(), fleck=rng();
      const weather=large*.27+medium*.27+sand*.2+micro*.14+grain*.12;
      const side=abs(a-.5);
      const patch=(cx,cy,w,h)=>Math.exp(-(((side-cx)/w)**2+((b-cy)/h)**2));
      const growth=.193*patch(.13,.332,.041,.072)+.174*patch(.106,.216,.044,.033)
        +.151*patch(.203,.287,.031,.174)+.065*patch(.25,.09,.29,.091)
        -.145*patch(0,.299,.092,.14);
      const pit=clamp((.247-sand*.5-micro*.28-grain*.22)*14);
      const fault=abs(noise(a,b,11)-.53);
      const vein=clamp(1-fault*285)*clamp((medium-.46)*8);
      const moss=clamp((weather+growth+.123*fine-.656)*25);
      const value=139+(large-.5)*29+(medium-.5)*34+(sand-.5)*41+(micro-.5)*46+
        (grain-.5)*39+(fleck-.5)*32-98*pit-71*vein;
      const green=37+medium*38+grain*97+fine*49;
      data[k++]=255*clamp(mix(value*1.016,green*.745,moss)/255);
      data[k++]=255*clamp(mix(value*.973,green,moss)/255);
      data[k++]=255*clamp(mix(value*.87,green*.195,moss)/255);
    }
  }
  return png(width,height,data);
}
