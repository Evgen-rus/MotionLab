import * as THREE from 'three';
import {GLTFLoader} from '/three/examples/jsm/loaders/GLTFLoader.js';
import {OrbitControls} from '/three/examples/jsm/controls/OrbitControls.js';

const view = document.querySelector('#view');
const status = document.querySelector('#status');
try {
  const res = await fetch('/model/' + encodeURIComponent(view.dataset.id));
  if (!res.ok) throw Error();
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(url => {
    if (/^(blob:|data:)/.test(url)) return url;
    throw Error('External GLB resource');
  });
  const gltf = await new GLTFLoader(manager).parseAsync(await res.arrayBuffer(), '');
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x222933);
  scene.add(gltf.scene, new THREE.HemisphereLight(0xfff7e5,0xaabbd0,2));
  const light = new THREE.DirectionalLight(0xffffff,2);
  light.position.set(3,5,4);
  scene.add(light);
  const bounds = new THREE.Box3().setFromObject(gltf.scene);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) throw Error();
  const camera = new THREE.PerspectiveCamera(42,1,sphere.radius/100,sphere.radius*100);
  const renderer = new THREE.WebGLRenderer({antialias:true});
  view.append(renderer.domElement);
  const controls = new OrbitControls(camera,renderer.domElement);
  controls.target.copy(sphere.center);
  camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(1,.65,1.4).normalize(),sphere.radius*3.1);
  controls.update();
  const mixer = new THREE.AnimationMixer(gltf.scene);
  if (gltf.animations[0]) mixer.clipAction(gltf.animations[0]).play();
  const clock = new THREE.Clock();
  new ResizeObserver(() => {
    camera.aspect = view.clientWidth/view.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(view.clientWidth,view.clientHeight,false);
  }).observe(view);
  renderer.setAnimationLoop(() => {
    mixer.update(Math.min(clock.getDelta(),.1));
    renderer.render(scene,camera);
  });
  status.textContent = 'Поворот — перетаскиванием, масштаб — колёсиком.';
} catch {
  status.textContent = 'Не удалось открыть модель. Исходное изображение доступно в карточке.';
}
