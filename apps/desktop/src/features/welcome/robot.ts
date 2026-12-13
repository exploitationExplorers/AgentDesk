import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

const shell = new THREE.MeshStandardMaterial({ color: 0xe6e9ee, roughness: 0.3, metalness: 0.12 });
const joint = new THREE.MeshStandardMaterial({ color: 0x262629, roughness: 0.42, metalness: 0.35 });
const visor = new THREE.MeshStandardMaterial({ color: 0x0c1220, roughness: 0.18, metalness: 0.4 });
const rim = new THREE.MeshStandardMaterial({ color: 0x8b8c8e, roughness: 0.27, metalness: 0.84 });
const led = new THREE.MeshBasicMaterial({ color: 0xb4f7ff });
const graphite = new THREE.MeshStandardMaterial({
  color: 0x48484d,
  roughness: 0.32,
  metalness: 0.62,
});
const geometries = new Map<string, THREE.BufferGeometry>();
function geometry(key: string, create: () => THREE.BufferGeometry) {
  if (!geometries.has(key)) geometries.set(key, create());
  return geometries.get(key)!;
}
function at<T extends THREE.Object3D>(
  parent: THREE.Object3D,
  object: T,
  x: number,
  y: number,
  z: number,
) {
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}
function box(
  parent: THREE.Object3D,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  r: number,
) {
  const shape = geometry(
    [w, h, d, r].join(":"),
    () => new RoundedBoxGeometry(w, h, d, r > 0.12 ? 6 : 3, r),
  );
  return at(parent, new THREE.Mesh(shape, material), x, y, z);
}
function ball(
  parent: THREE.Object3D,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
  r: number,
) {
  const shape = geometry("sphere", () => new THREE.SphereGeometry(1, 32, 24));
  const mesh = at(parent, new THREE.Mesh(shape, material), x, y, z);
  mesh.scale.setScalar(r);
  return mesh;
}
function disk(
  parent: THREE.Object3D,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
  r: number,
  d: number,
  axis: "x" | "y" | "z" = "y",
) {
  const shape = geometry("cylinder", () => new THREE.CylinderGeometry(1, 1, 1, 64));
  const mesh = at(parent, new THREE.Mesh(shape, material), x, y, z);
  mesh.scale.set(r, d, r);
  if (axis === "x") mesh.rotation.z = Math.PI / 2;
  if (axis === "z") mesh.rotation.x = Math.PI / 2;
  return mesh;
}
function ring(
  parent: THREE.Object3D,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
  r: number,
  t: number,
) {
  const shape = geometry(`ring${r}:${t}`, () => new THREE.TorusGeometry(r, t, 12, 56));
  const mesh = at(parent, new THREE.Mesh(shape, material), x, y, z);
  mesh.rotation.y = Math.PI / 2;
  return mesh;
}
function makeFace(head: THREE.Group) {
  // A curved faceplate catches a continuous reflection around the bezel.
  box(head, shell, 0, 0, 0, 2.36, 1.81, 1.72, 0.66);
  box(head, rim, 0, -0.02, 0.29, 2.19, 1.59, 1.29, 0.57);
  box(head, joint, 0, -0.02, 0.32, 2.16, 1.56, 1.3, 0.56);
  box(head, visor, 0, -0.02, 0.37, 2.1, 1.51, 1.3, 0.55);
  const eyes = at(head, new THREE.Group(), 0, -0.02, 1.023);
  for (const side of [-1, 1]) {
    box(eyes, led, side * 0.389, 0.025, 0, 0.114, 0.365, 0.039, 0.019).scale.z = 1;
    for (const end of [-1, 1])
      ball(eyes, led, side * 0.389, 0.025 + end * 0.174, 0, 0.057).scale.z = 0.019;
    for (let n = 0; n < 3; n++)
      box(
        head,
        graphite,
        side * (0.57 + n * 0.045),
        -0.27,
        1.01,
        0.018,
        0.068,
        0.02,
        0.009,
      ).rotation.z = -0.34;
  }
  const grin = at(
    head,
    new THREE.Mesh(
      geometry("smile", () => new THREE.TorusGeometry(0.12, 0.021, 8, 32, 1.92)),
      led,
    ),
    0,
    -0.076,
    1.029,
  );
  grin.rotation.z = -Math.PI / 2 - 0.96;
  return eyes;
}
function headset(head: THREE.Group, accent: THREE.Material, side: number) {
  disk(head, joint, side * 1.15, 0, -0.024, 0.5, 0.18, "x");
  ring(head, graphite, side * 1.23, 0, -0.024, 0.45, 0.05);
  disk(head, accent, side * 1.295, 0, -0.024, 0.439, 0.16, "x");
  ring(head, accent, side * 1.36, 0, -0.024, 0.39, 0.05);
  disk(head, accent, side * 1.39, 0, -0.024, 0.388, 0.044, "x");
  ring(head, joint, side * 1.413, 0, -0.024, 0.255, 0.012);
  disk(head, joint, side * 1.42, 0, -0.024, 0.219, 0.022, "x");
  ring(head, graphite, side * 1.44, 0, -0.024, 0.181, 0.018);
  for (const direction of [-1, 1])
    for (const slope of [-1, 1])
      box(
        head,
        shell,
        side * 1.453,
        slope * 0.04,
        direction * 0.069 - 0.024,
        0.01,
        0.107,
        0.035,
        0.005,
      ).rotation.x = -direction * slope * 0.55;
  for (let n = 0; n < 5; n++)
    box(head, joint, side * 1.17, 0.11 - n * 0.078, -0.49, 0.02, 0.032, 0.099, 0.01);
}
function makeLimb(body: THREE.Group, accent: THREE.Material, side: number) {
  const arm = at(body, new THREE.Group(), side * 0.644, 0.265, 0);
  ball(arm, joint, 0, 0, 0, 0.222);
  box(arm, shell, side * 0.086, -0.253, 0, 0.377, 0.65, 0.476, 0.182);
  disk(arm, accent, side * 0.09, -0.46, 0, 0.192, 0.097);
  disk(arm, joint, side * 0.09, -0.553, 0, 0.155, 0.115);
  const glove = at(arm, new THREE.Group(), side * 0.09, -0.708, 0.028);
  box(glove, graphite, 0, 0, 0, 0.338, 0.34, 0.365, 0.128);
  for (let n = 0; n < 3; n++)
    box(glove, joint, 0.015 * side, -0.105 + n * 0.095, 0.115, 0.302, 0.084, 0.19, 0.041);
  ball(glove, joint, -side * 0.12, 0.059, 0.181, 0.09);
  const leg = at(body, new THREE.Group(), side * 0.32, -0.418, 0);
  disk(leg, joint, 0, -0.145, 0, 0.162, 0.32);
  box(leg, shell, 0, -0.345, 0, 0.416, 0.48, 0.479, 0.162);
  disk(leg, accent, 0, -0.442, 0, 0.216, 0.116);
  box(leg, joint, 0, -0.615, 0.077, 0.528, 0.202, 0.74, 0.098);
  box(leg, shell, 0, -0.558, 0.094, 0.535, 0.252, 0.746, 0.122);
  box(leg, graphite, 0, -0.703, 0.096, 0.475, 0.045, 0.65, 0.021);
  return { arm, leg, side };
}
export function createRobot(color: number) {
  const accent = new THREE.MeshStandardMaterial({ color, roughness: 0.31, metalness: 0.15 });
  const root = new THREE.Group(),
    body = at(root, new THREE.Group(), 0, -0.79, 0),
    head = at(body, new THREE.Group(), 0, 1.49, 0);
  const eyes = makeFace(head);
  for (const side of [-1, 1]) headset(head, accent, side);
  const antenna = at(head, new THREE.Group(), 0.66, 0.75, -0.12);
  antenna.rotation.z = -0.27;
  disk(antenna, joint, 0, 0.041, 0, 0.114, 0.159);
  disk(antenna, rim, 0, 0.27, 0, 0.041, 0.42);
  ball(antenna, accent, 0, 0.509, 0, 0.13);
  box(body, accent, 0, 0.038, -0.46, 1.442, 1.006, 0.615, 0.217);
  disk(body, joint, 0, 0.516, 0, 0.377, 0.217);
  box(body, graphite, 0, -0.234, 0, 1.133, 0.641, 0.874, 0.29);
  box(body, shell, 0, 0.005, 0, 1.278, 0.989, 1.02, 0.36);
  box(body, joint, 0, 0.02, 0.501, 0.69, 0.34, 0.056, 0.028);
  for (let n = 0; n < 3; n++)
    box(body, n === 0 ? led : accent, -0.209 + n * 0.086, 0.027, 0.533, 0.048, 0.117, 0.012, 0.006);
  for (let n = 0; n < 5; n++)
    box(body, graphite, 0.032 + n * 0.043, 0.022, 0.534, 0.02, 0.139, 0.009, 0.004);
  const limbs = [-1, 1].map((side) => makeLimb(body, accent, side));
  function pose(
    time: number,
    run: number,
    turn: number,
    lookX: number,
    lookY: number,
    wave: number,
    phase: number,
  ) {
    const cycle = time * 11 + phase,
      breathe = Math.sin(time * 2.35 + phase);
    root.rotation.set(0.087, turn, 0.04 * breathe + 0.065 * run * Math.sin(cycle), "YXZ");
    body.position.y = -0.79 + 0.035 * breathe + 0.13 * run * Math.abs(Math.sin(cycle));
    body.rotation.x = 0.21 * run;
    head.rotation.set(
      -0.073 + 0.1 * lookY + 0.024 * breathe,
      0.267 * lookX + 0.052 * Math.sin(time * 1.6),
      0.062 + 0.063 * Math.sin(time * 1.72 + phase) - wave * 0.16,
    );
    eyes.scale.y = 1 - 0.945 * Math.pow(Math.max(0, Math.cos(time * 1.97 + phase)), 155);
    eyes.position.x = 0.051 * lookX;
    eyes.position.y = -0.02 - 0.051 * lookY;
    antenna.rotation.z = -0.27 + 0.09 * Math.sin(time * 3 + phase) + run * 0.22 * Math.sin(cycle);
    for (const { arm, leg, side } of limbs) {
      const swing = side * Math.sin(cycle) * run,
        raised = side === 1 ? wave : 0;
      arm.rotation.z =
        side * (0.375 + 0.07 * breathe) + raised * (1.81 + 0.29 * Math.sin(time * 9));
      arm.rotation.x = -0.36 + swing * 0.92 - raised * 0.25;
      leg.rotation.set(
        -0.165 - 0.231 * side - swing * 1.07,
        side * 0.129,
        side * (0.136 - 0.05 * breathe),
      );
    }
  }
  return { root, pose };
}
