// Map local CSS pixels to a BARI plate, with an independent geometric check.
// The four names are ordered clockwise in screen space, starting at top left.
export function displayPlane(anchor, index, {width, height, corners, center, plate, tolerance = 1}) {
  const fail = message => { throw new Error('Display frame ' + index + ': ' + message); };
  if (![width, height, tolerance].every(v => Number.isFinite(v) && v > 0) ||
      !Number.isSafeInteger(index) || index < 0 || !Array.isArray(corners) || corners.length !== 4 ||
      new Set([...corners, center]).size !== 5 ||
      ![...corners, center].every(name => typeof name === 'string' && name.length)) fail('invalid inputs');
  const read = name => {
    const p = anchor(index, name, plate);
    if (!p || p.occluded !== false || ![p.x,p.y,p.depth].every(Number.isFinite) || p.depth <= 0)
      fail('missing or unverified visible point ' + name);
    return p;
  };
  const points = corners.map(read);
  const check = read(center);
  for (let i = 0; i < 4; ++i) {
    const a = points[i], b = points[(i+1)%4], c = points[(i+2)%4];
    const ux = b.x-a.x, uy = b.y-a.y, vx = c.x-b.x, vy = c.y-b.y;
    const len = Math.hypot(ux,uy), next = Math.hypot(vx,vy);
    if (len < 1 || ux*vy-uy*vx <= 1e-5*len*next) fail('mirrored or degenerate display');
  }
  const [a,b,c,d] = points;
  // Unit square to general quadrilateral, followed by scaling the input axes.
  const dx1=b.x-c.x, dx2=d.x-c.x, dx3=a.x-b.x+c.x-d.x;
  const dy1=b.y-c.y, dy2=d.y-c.y, dy3=a.y-b.y+c.y-d.y;
  const det=dx1*dy2-dx2*dy1;
  const g=(dx3*dy2-dx2*dy3)/det, h=(dx1*dy3-dx3*dy1)/det;
  if (!(Math.min(1+g,1+h,1+g+h)>1e-7)) fail('invalid perspective');
  const matrix = [
    (b.x-a.x+g*b.x)/width, (b.y-a.y+g*b.y)/width, 0, g/width,
    (d.x-a.x+h*d.x)/height, (d.y-a.y+h*d.y)/height, 0, h/height,
    0,0,1,0, a.x,a.y,0,1
  ];
  function project(x,y) {
    const w = matrix[3]*x + matrix[7]*y + 1;
    return {x:(matrix[0]*x+matrix[4]*y+a.x)/w, y:(matrix[1]*x+matrix[5]*y+a.y)/w};
  }
  const mid = project(width/2,height/2);
  const error = Math.hypot(check.x-mid.x,check.y-mid.y);
  if (!matrix.every(Number.isFinite) || !(error <= tolerance)) fail('center error ' + error + 'px');
  return {transform:'matrix3d(' + matrix.join(',') + ')', project, error, points, matrix, width, height};
}

// An explicit pixel path for proof renders. Browser layers can round texture
// samples differently on the first draw and after a seek. Source is opaque.
export function rasterPlane(plane, source, radius = 0) {
  const {width:w,height:h,matrix:m,points}=plane;
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w<1 || h<1 ||
      !(source instanceof Uint8ClampedArray || source instanceof Uint8Array) ||
      source.length!==w*h*4 || !Number.isFinite(radius) || radius<0 ||
      radius>Math.min(w,h)/2) throw Error('Invalid raster source');
  for (let p=3;p<source.length;p+=4) {
    if (source[p]!==255) throw Error('Display requires an opaque, pre-masked source');
  }
  const left=Math.floor(Math.min(...points.map(p=>p.x)));
  const top=Math.floor(Math.min(...points.map(p=>p.y)));
  const width=Math.ceil(Math.max(...points.map(p=>p.x)))-left;
  const height=Math.ceil(Math.max(...points.map(p=>p.y)))-top;
  if (!(width>0 && height>0 && width*height<=4096*4096)) throw Error('Invalid raster bounds');
  const data=new Uint8ClampedArray(width*height*4);
  // Adjugate of the 3x3 homography. Its scale cancels in homogeneous division.
  const [a,d,,g,b,e,,k,,,,,c,f]=m;
  const A=e-f*k,B=c*k-b,C=b*f-c*e,D=f*g-d,E=a-c*g,F=c*d-a*f,G=d*k-e*g,H=b*g-a*k,I=a*e-b*d;
  for(let j=0; j<height; j++){
    const y=top+j+.5, u0=B*y+C, v0=E*y+F, q0=H*y+I;
    for(let i=0; i<width; i++){
      const x=left+i+.5,q=G*x+q0;
      const u=(A*x+u0)/q,v=(D*x+v0)/q;
      if(u<0||v<0||u>=w||v>=h) continue;
      const dx=Math.min(u,w-u),dy=Math.min(v,h-v);
      const edge=dx<radius && dy<radius ? radius-Math.hypot(radius-dx,radius-dy) : Math.min(dx,dy);
      if(edge<-.5) continue;
      const sx=Math.max(0,u-.5), sy=Math.max(0,v-.5);
      const x0=Math.floor(sx),y0=Math.floor(sy), fx=sx-x0,fy=sy-y0;
      const row=(y0*w+x0)*4, right=x0+1<w?4:0, down=y0+1<h?w*4:0;
      const dest=(j*width+i)*4;
      for(let channel=0;channel<3;channel++){
        const p=row+channel;
        data[dest+channel]=(1-fy)*((1-fx)*source[p]+fx*source[p+right])+
          fy*((1-fx)*source[p+down]+fx*source[p+down+right]);
      }
      data[dest+3]=255*Math.min(1,edge+.5);
    }
  }
  return {left,top,width,height,data};
}

// Verify the very same bytes used for decoding, without a second path lookup.
// A trusted scene owns the digest list. Hashing never certifies anonymisation.
export async function verifiedPng(base64, expected) {
  if (typeof base64!=='string' || !/^[a-f0-9]{64}$/.test(expected) || base64.length>24*1024*1024)
    throw Error('Invalid display asset');
  const bytes=Uint8Array.from(atob(base64),s=>s.charCodeAt(0));
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  if (Array.from(digest,v=>v.toString(16).padStart(2,'0')).join('')!==expected)
    throw Error('Display frame hash mismatch');
  if (![137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)) throw Error('Expected PNG');
  return 'data:image/png;base64,'+base64;
}

// Editable hard cuts between *reviewed*, inclusive frame ranges. No interpolation.
export function frameAt(t, fps, ranges) {
  if (!Number.isFinite(t) || t < 0 || !Number.isFinite(fps) || fps <= 0 ||
      !Array.isArray(ranges) || !ranges.length) throw Error('Invalid footage time or ranges');
  let offset = Math.floor(t*fps+1e-7);
  for (const pair of ranges) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isSafeInteger) ||
        pair[0] < 1 || pair[1] < pair[0]) throw Error('Invalid footage range');
  }
  for (const [start, end] of ranges) {
    if (offset <= end-start) return start + offset;
    offset -= end-start+1;
  }
  return ranges.at(-1)[1];
}
