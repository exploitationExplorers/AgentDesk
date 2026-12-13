import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { cameraPath, ease } from "./tour";
import { placeStudio } from "./desk-set";
import modelUrl from "./previews/workdesk.glb?url";
import { disposeScene } from "./dispose-scene";

function prepareModel(model: THREE.Group) {
  const deck = new THREE.Group(),
    lid = new THREE.Group();
  lid.position.set(0, 1.2, -11.2);
  deck.add(lid);
  for (const part of [...model.children]) {
    if (!(part instanceof THREE.Mesh)) continue;
    const material = part.material;
    if (["base", "keys", "surface-2", "surface-3"].includes(part.name)) {
      deck.add(part);
      part.castShadow = part.name === "base";
      part.receiveShadow = true;
      material.envMapIntensity = 0.38;
      if (material.map) material.map.anisotropy = 8;
      if (part.name === "keys")
        Object.assign(material, { roughness: 0.78, metalness: 0.06, envMapIntensity: 0.06 });
      continue;
    }
    if (!["surface-4", "surface-5", "mac-screen"].includes(part.name)) continue;
    part.position.sub(lid.position);
    lid.add(part);
    if (part.name === "surface-4") part.castShadow = true;
    if (part.name === "surface-5")
      part.material = new THREE.MeshBasicMaterial({ color: 0x09090b, toneMapped: false });
    // Punch out the display after drawing the desk so the projected DOM stays sharp and clickable.
    if (part.name === "mac-screen") {
      part.material = new THREE.MeshBasicMaterial({
        color: 0,
        transparent: true,
        opacity: 0,
        blending: THREE.NoBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
      });
      part.renderOrder = 4;
    }
  }
  return { deck, lid, studio: placeStudio(model, deck) };
}

export async function createMac(environment: THREE.Texture, mac: HTMLElement) {
  const model = await new GLTFLoader().loadAsync(modelUrl);
  const { deck, lid, studio } = prepareModel(model.scene);
  const camera = new THREE.PerspectiveCamera(27, 1, 1, 340);
  const scene = new THREE.Scene();
  scene.environment = environment;
  scene.environmentIntensity = 0.52;
  const sun = new THREE.DirectionalLight(0xfff7ef, 1.75);
  sun.position.set(-25, 50, 28);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -48, right: 42, top: 55, bottom: -42, far: 165 });
  sun.shadow.mapSize.set(1536, 1536);
  sun.shadow.normalBias = 0.035;
  sun.shadow.bias = -0.00013;
  sun.shadow.radius = 3;
  sun.shadow.intensity = 0.52;
  deck.add(sun, sun.target);
  scene.add(deck, new THREE.HemisphereLight(0xfffeff, 0xe2dfdb, 1.46));
  const glass = mac.querySelector<HTMLElement>(".screen")!;
  const display = new THREE.Matrix4()
    .makeTranslation(-14.95, 21.79288 - lid.position.y, -16.701 - lid.position.z)
    .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 12))
    .scale(new THREE.Vector3(29.9 / 1440, -19.42 / 936, 1));
  const matrix = new THREE.Matrix4();
  const launch = performance.now() / 1000;
  const point = new THREE.Vector3();
  function draw(
    renderer: THREE.WebGLRenderer,
    position: number,
    time: number,
    portrait: boolean,
    top: number,
    still: boolean,
    hover: number,
  ) {
    const { center, sweep, direction, laptop, progress } = cameraPath(position, portrait);
    if (!laptop) return;
    const width = innerWidth,
      height = innerHeight - top;
    const arrival = still ? 1 : ease((time - launch) / 1.26 + position * 2);
    const side = direction * (1 - 2 * progress);
    const pitch = 0.335 + 0.22 * sweep;
    const yaw = side * 0.183 + direction * 0.47 * sweep + hover * 0.095 + (1 - arrival) * 0.39;
    const size = portrait
      ? Math.min(width * 0.83, innerHeight * 0.392)
      : Math.min(width * 0.437, innerHeight * 0.705);
    const distance = 153 - 60 * sweep;
    const focal = (size * (1 - sweep * 0.1) * (distance - 10)) / 31.3;
    const x = width * center + side * size * 0.04;
    const y =
      innerHeight * ((portrait ? 0.677 : 0.507) + (1 - laptop) * 0.92 + 0.065 * (1 - arrival)) -
      top;
    camera.position.set(0, 11.95, distance);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(height / (2 * focal)));
    camera.setViewOffset(width, height, width / 2 - x, height / 2 - y, width, height);
    camera.updateMatrixWorld();
    deck.rotation.set(pitch, yaw, 0, "XYZ");
    lid.rotation.x = (1 - arrival) * 1.21 + 0.12 * sweep + 0.82 * (1 - laptop);
    studio.animate(position, time, still);
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.render(scene, camera);
    matrix
      .set(width / 2, 0, 0, width / 2, 0, -height / 2, 0, height / 2 + top, 0, 0, 0, 0, 0, 0, 0, 1)
      .multiply(camera.projectionMatrix)
      .multiply(camera.matrixWorldInverse)
      .multiply(lid.matrixWorld)
      .multiply(display);
    matrix.multiplyScalar(1 / matrix.elements[15]);
    matrix.elements[10] = 1;
    glass.style.transform = `matrix3d(${matrix.elements.join(",")})`;
    mac.style.setProperty("--x", `${width * center}px`);
    mac.style.setProperty("--y", `${y + top + size * 0.543}px`);
    mac.style.setProperty("--settled", String((1 - sweep) * arrival));
  }
  function anchor(index: number, top: number) {
    point.set(0, 1.2, 0).applyMatrix4(studio.cast[index]!.matrixWorld).project(camera);
    return [
      ((1 + point.x) * innerWidth) / 2,
      top + ((1 - point.y) * (innerHeight - top)) / 2,
    ] as const;
  }
  return {
    draw,
    anchor,
    greet: studio.greet,
    dispose() {
      sun.shadow.dispose();
      disposeScene(scene, model.scene);
      glass.style.transform = "";
    },
  };
}
