import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {build,read,save,take,sha,idOf} from './world.mjs';
import {landscape} from './landscape.mjs';
import {masonry} from './masonry.mjs';
import {botany} from './botany.mjs';
import {growth} from './growth.mjs';
import {lush} from './lush.mjs';
import {biomes} from './biomes.mjs';
import {idol} from './idol.mjs';
import {exportLayer} from './glb.mjs';

const [command,source,destination,option]=process.argv.slice(2);
if(command==='build' && destination) {
  const revision=sha(['world','landscape','masonry','carving','botany','growth','idol','stone','lush','biomes'].map(name=>
    readFileSync(new URL('./'+name+'.mjs',import.meta.url),'utf8')).join('\n'));
  console.log(build(read(source),resolve(destination),{...landscape,...masonry,...botany,...growth,...lush,...biomes,
    idol:{generate:idol},
    native:{generate:(_,layer)=>layer.fragment}},revision,option));
} else if(command==='glb' && destination && option) {
  console.log(exportLayer(source,destination,option));
} else if (command==='shot' && destination) {
  const start=performance.now();
  const scene=read(join(source,'scene.json'));
  const keys=read(option??join(source,'routes.json'))[idOf(destination)];
  const output=join(source,'shot-'+destination+'.json');
  save(output,take(scene,keys));
  console.log({output,ms:performance.now()-start});
} else throw Error('build <world.json> <new directory> [previous directory] | shot <directory> <name> [routes.json] | glb <directory> <layer> <new.glb>');
