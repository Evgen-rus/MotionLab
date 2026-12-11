// Portable projection ruler. Only the BARI CLI is needed to render the generated scene.
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {args, freshOutput, json} from '../../.agents/skills/motionlab/scripts/lib.mjs';

export function projectionFixture() {
  // Zero-thickness faces parallel to the sensor. A sphere has a different silhouette.
  const segments = 192;
  const circle = {version:1, vertices:[[0,0,0]], triangles:[]};
  for (let i=0; i<segments; ++i) {
    const t = 2*Math.PI*i/segments;
    circle.vertices.push([Math.cos(t)/2, Math.sin(t)/2, 0]);
    circle.triangles.push([0,i+1,1+(i+1)%segments]);
  }
  const scene = {
    version:1, seed:137,
    camera:{position:[0,0,0],target:[0,0,-1],fov_deg:360/Math.PI*Math.atan(3/8)},
    atmosphere:{ambient:1,sky_top:[.007,.014,.029],sky_horizon:[.007,.014,.029],fog_density:0},
    sun:{direction:[0,1,1],intensity:0},
    meshes:{disc:'disc.mesh.json'},
    materials:{amber:{color:[.98,.27,.024],emission:.42},blue:{color:[.028,.37,1],emission:.42}},
    nodes:[
      {id:'small',mesh:'disc',material:'amber',transform:{position:[-1.1,0,-4]}},
      {id:'large',mesh:'disc',material:'blue',transform:{position:[1.25,0,-4],scale:[2,2,2]}}
    ],
    animation:[{target:'/large',property:'position',keys:[4,8,12,4].map((z,time)=>({time,value:[1.25,0,-z]}))}]
  };
  const anchors = {version:1,anchors:['small','large'].flatMap(id=>[
    {name:id+'Left',node:'/'+id,point:[-.5,0,0]},
    {name:id+'Right',node:'/'+id,point:[.5,0,0]}
  ])};
  return {scene, circle, anchors};
}

export function writeProjectionFixture(dir) {
  const {scene,circle,anchors}=projectionFixture();
  json(join(dir,'disc.mesh.json'),circle);
  json(join(dir,'points.json'),anchors);
  json(join(dir,'discs.json'),scene);
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const options=args();
  if (Object.keys(options).join()!=='out') throw Error('Specify only --out projects/<benchmark>/<new folder>');
  const folder=freshOutput(options.out);
  writeProjectionFixture(folder);
  console.log(folder);
}
