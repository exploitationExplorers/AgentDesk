import * as THREE from "three";
import { ease, mix } from "./tour";

function blueprint() {
  const canvas = document.createElement("canvas");
  canvas.width = 1800;
  canvas.height = 1400;
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "#f6f3e9";
  pen.fillRect(0, 0, 1800, 1400);
  pen.strokeStyle = "#dedad0";
  for (let x = 0; x < 1800; x += 32) pen.strokeRect(x, 0, 0, 1400);
  for (let y = 0; y < 1400; y += 32) pen.strokeRect(0, y, 1800, 0);
  pen.lineWidth = 2;
  pen.strokeStyle = "#a29b8a";
  pen.strokeRect(48, 44, 1704, 1312);
  pen.strokeRect(66, 340, 184, 356);
  pen.strokeRect(1450, 1180, 302, 176);
  pen.font = "bold 23px monospace";
  pen.fillStyle = "#777368";
  pen.fillText("AGENTDESK", 87, 376);
  pen.fillText("FIG. 01", 80, 655);
  pen.fillText("A–01  /  STUDIO", 1490, 1242);
  for (const radius of [42, 60, 76]) {
    pen.beginPath();
    pen.arc(158, 507, radius, 0, Math.PI * 2);
    pen.stroke();
  }
  for (let x = 64; x < 1752; x += 16) pen.fillRect(x, 1356, 1, x % 80 === 0 ? 20 : 9);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const paper = new THREE.Mesh(
    new THREE.PlaneGeometry(45, 35),
    new THREE.MeshStandardMaterial({ map, roughness: 1 }),
  );
  paper.rotation.set(-Math.PI / 2, 0, -0.035);
  paper.position.set(0, -0.045, 1);
  paper.receiveShadow = true;
  return paper;
}

const desks: [number, number, number][] = [
  [5, 1.63, -3.5],
  [-5, 1.63, -4.8],
  [-11.2, 1.56, 9],
  [-8.1, 1.56, 9.5],
  [-4.6, 1.56, 9.3],
  [2.35, 1.56, 9.3],
  [8.8, 1.56, 9.1],
];
export function placeStudio(model: THREE.Group, deck: THREE.Group) {
  const cast: THREE.Mesh[] = [];
  for (const node of [...model.children]) {
    if (!(node instanceof THREE.Mesh)) continue;
    if (node.name.startsWith("bot-")) cast.push(node);
    else if (!/^surface-(9|1\d|20)$/.test(node.name)) continue;
    node.castShadow = true;
    node.receiveShadow = true;
    deck.add(node);
  }
  if (cast.length !== desks.length) throw new Error("Unexpected desk cast");
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 180),
    new THREE.ShadowMaterial({ opacity: 0.14 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.09;
  floor.receiveShadow = true;
  deck.add(blueprint(), floor);
  const greetings = cast.map(() => -10);
  function animate(position: number, clock: number, still: boolean) {
    const chapter = Math.floor(position);
    cast.forEach((actor, index) => {
      const [x, y, z] = desks[index]!;
      const phase = index * 1.91;
      const travel = ease((position - chapter - 0.06 - index * 0.025) / 0.71);
      const progress = chapter % 2 ? 1 - travel : travel;
      const arc = Math.sin(progress * Math.PI);
      const tick = still ? 0 : clock;
      const wave = still ? 0 : Math.max(0, 1 - (clock - greetings[index]!) / 1.4);
      const hop =
        0.3 * Math.max(0, Math.sin(tick * 2.6 + phase)) ** 5 + wave * Math.abs(Math.sin(tick * 9));
      actor.position.set(
        mix(x, x * 0.77 + 1.5, progress),
        y + hop + arc * (0.2 + Math.abs(Math.sin(travel * 17 + phase)) * 0.95),
        mix(z, z * 0.6, progress) + arc * Math.sin(phase) * 1.5,
      );
      actor.rotation.set(
        0,
        0.17 + 0.14 * Math.sin(tick * 1.3 + phase) + arc * (chapter % 2 ? 1 : -1),
        0.057 * Math.sin(tick * 2 + phase) + wave * 0.26 * Math.sin(tick * 9),
      );
      actor.scale.setScalar(0.91 + 0.045 * hop);
    });
  }
  return {
    cast,
    animate,
    greet: (index: number) => {
      greetings[index] = performance.now() / 1000;
    },
  };
}
