import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { createRobot } from "./robot";
import { flightTrail } from "./trails";
import { disposeScene } from "./dispose-scene";
import type { WebGLRenderer } from "three";
import { createMac } from "./mac-scene";
import { ease, mix, phoneChapter, finale } from "./tour";
import { anchoredFrame, compactPoses, desktopPoses } from "./crew-paths";
export function buildCrew(root: HTMLElement, refresh: () => void) {
  const container = root.querySelector<HTMLElement>(".mates")!;
  const targets = Array.from(root.querySelectorAll<HTMLButtonElement>(".hitboxes button"));
  const listeners = new AbortController();
  const { signal } = listeners;
  let environment: THREE.WebGLRenderTarget | undefined;
  let renderer: WebGLRenderer | undefined;
  let mac: Awaited<ReturnType<typeof createMac>> | undefined;
  let disposed = false;
  const scene = new THREE.Scene(),
    camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
  camera.position.z = 2500;
  const bots = [0x296aff, 0xff682b, 0x926dff].map(createRobot);
  const trails = [0x278cff, 0xff8236, 0x956cff].map(flightTrail);
  scene.add(...trails.map((trail) => trail.mesh));
  const canvas = document.createElement("canvas");
  const sprites = container.querySelectorAll("img");
  function fallback() {
    mac?.dispose();
    mac = undefined;
    root.classList.remove("spatial");
    environment?.dispose();
    environment = undefined;
    renderer?.dispose();
    renderer = undefined;
    canvas.hidden = true;
    container.classList.remove("ready");
    scene.environment = null;
    disposeScene(scene);
    targets.forEach((button, index) => {
      button.hidden = index >= 3;
    });
    if (!signal.aborted) refresh();
  }
  try {
    renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      canvas,
      powerPreference: "high-performance",
    });
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.65;
    const lighting = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    environment = lighting.fromScene(room, 0.04);
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.47;
    renderer.autoClear = false;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    createMac(scene.environment, root.querySelector<HTMLElement>(".world")!)
      .then((model) => {
        if (!renderer || disposed) return model.dispose();
        mac = model;
        root.classList.add("spatial");
        refresh();
      })
      .catch(() => {
        if (!signal.aborted) fallback();
      });
    room.dispose();
    lighting.dispose();
    const sun = new THREE.DirectionalLight(0xfff5e2, 1.26);
    sun.position.set(-3, 5, 4);
    const edge = new THREE.DirectionalLight(0xc1e5ff, 2.22);
    edge.position.set(4, 3, -4);
    scene.add(
      sun,
      edge,
      new THREE.HemisphereLight(0xe3f4ff, 0x829bdf, 0.51),
      ...bots.map((bot) => bot.root),
    );
    container.append(canvas);
    canvas.addEventListener("webglcontextlost", fallback, { signal });
  } catch {
    fallback();
  }
  let width = 0,
    height = 0,
    portrait = false,
    unit = 0,
    viewTop = 0,
    viewW = 0,
    viewH = 0;
  function resize(mobile: boolean) {
    width = innerWidth;
    height = innerHeight;
    portrait = mobile;
    unit = mobile ? Math.min(height, width * 2.24) : Math.min(height, width * 0.635);
    viewTop = Math.floor(height * (mobile ? 0.37 : 0.035));
    viewH = height - viewTop;
    viewW = width;
    camera.left = -viewW / 2;
    camera.right = viewW / 2;
    camera.top = viewH / 2;
    camera.bottom = -viewH / 2;
    camera.updateProjectionMatrix();
    canvas.style.top = `${viewTop}px`;
    renderer?.setPixelRatio(Math.min(devicePixelRatio, 1.65, Math.sqrt(2650000 / (viewW * viewH))));
    renderer?.setSize(viewW, viewH);
  }
  let arrival: number | undefined;
  const hello = [-5, -5, -5];
  let pointerX = 0.5,
    pointerY = 0.5,
    lookX = 0.5,
    lookY = 0.5;
  root.addEventListener(
    "pointerleave",
    () => {
      pointerX = pointerY = 0.5;
    },
    { signal },
  );
  root.addEventListener(
    "pointermove",
    (event) => {
      pointerX = event.clientX / width;
      pointerY = event.clientY / height;
    },
    { signal },
  );
  targets.forEach((button, index) => {
    button.hidden = index >= 3;
    const greet = () => {
      hello[index] = performance.now() / 1000;
      mac?.greet(index);
    };
    button.addEventListener("click", greet, { signal });
    button.addEventListener("pointerenter", greet, { signal });
  });
  function draw(position: number, time: number, still: boolean) {
    arrival ??= time;
    const elapsed = time - arrival;
    const frames = portrait ? compactPoses : desktopPoses;
    const chapter = Math.min(finale - 1, Math.floor(position)),
      fraction = position - chapter;
    lookX += (pointerX - lookX) * 0.09;
    lookY += (pointerY - lookY) * 0.09;
    if (renderer) {
      renderer.clear();
      mac?.draw(
        renderer,
        position,
        time,
        portrait,
        viewTop,
        still,
        still || portrait ? 0 : lookX - 0.5,
      );
      renderer.clearDepth();
      if (mac && position >= 0.9 && position <= phoneChapter - 0.63) {
        container.classList.add("ready");
        targets.forEach((button, i) => {
          const [x, y] = mac!.anchor(i, viewTop);
          button.hidden = position > phoneChapter - 0.87;
          button.style.transform = `translate3d(${x}px,${y}px,0) scale(${unit * 0.0005})`;
        });
        return;
      }
      targets.forEach((button, i) => {
        button.hidden = i >= 3 || (position > 0.3 && position < phoneChapter - 0.23);
      });
      renderer.toneMapping = THREE.AgXToneMapping;
      renderer.toneMappingExposure = 1.65;
    }
    const visibility = !mac
      ? 1
      : position < 1
        ? 1 - ease((position - 0.51) / 0.36)
        : ease((position - phoneChapter + 0.48) / 0.45);
    const viewport = {
      width,
      height,
      unit,
      portrait,
      viewTop,
      mac: chapter === 0 ? undefined : mac,
    };
    bots.forEach((bot, index) => {
      const start = anchoredFrame(chapter, index, frames, viewport),
        end = anchoredFrame(chapter + 1, index, frames, viewport);
      const progress = ease((fraction - 0.08 - index * 0.047) / 0.73);
      const arc = Math.sin(progress * Math.PI),
        stride = Math.sin(progress * Math.PI * 4 + index),
        phase = index * 2.67;
      const run = arc * (0.79 + 0.21 * stride);
      const direction = Math.sign(end[0] - start[0]);
      const lift = chapter === 0 ? [0.117, -0.014, 0.008][index]! : [0.145, -0.055, 0.083][index]!;
      const size = unit * (mix(start[2], end[2], progress) + arc * (index === 0 ? 0.043 : 0.015));
      const tick = still ? 0.77 : elapsed;
      const entry = still ? 1 : ease((elapsed - index * 0.082) / 0.98);
      const wave = still
        ? Number(index === 0 && position === 0)
        : Math.max(
            ease((1.65 - (time - hello[index]!)) * 2) * ease((time - hello[index]!) * 6),
            index === 0 && position < 0.4
              ? Math.pow(Math.max(0, Math.cos(tick * 0.86 - 1.12)), 6)
              : 0,
          );
      const x =
        width * mix(start[0], end[0], progress) +
        unit *
          (arc * 0.041 * Math.sin(phase + progress * 6) + 0.005 * Math.sin(tick * 1.26 + phase));
      const y =
        height * mix(start[1], end[1], progress) -
        unit * arc * (lift + 0.048 * stride) +
        size * (0.035 * Math.sin(tick * 2.08 + phase) - wave * 0.063);
      const turn = mix(mix(start[3], end[3], progress), direction * 0.98, arc);
      bot.root.position.set(
        x - width / 2,
        height - y - viewH / 2 - size * 0.08 * (1 - entry),
        index === 0 ? 580 : 0,
      );
      bot.root.scale.setScalar((size / 4.05) * (0.95 + 0.05 * entry) * visibility);
      trails[index]!.follow(bot.root.position, still ? 0 : arc * visibility, size);
      bot.pose(
        tick,
        run,
        turn,
        still ? 0 : Math.tanh((lookX - x / width) * 3),
        still ? 0 : Math.tanh((lookY - y / height) * 3),
        wave,
        phase,
      );
      bot.root.rotation.z +=
        (1 - entry) * 0.07 + arc * (-direction * 0.26) + [0.075, -0.21, 0.19][index]!;
      targets[index]!.style.transform = `translate3d(${x}px,${y}px,0) scale(${size * 0.0072})`;
      if (!renderer) {
        const sprite = sprites[index]!;
        sprite.style.width = `${size * 1.06}px`;
        sprite.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%, -50%) rotate(${-12 * arc * direction + wave * 14}deg)`;
      }
    });
    renderer?.render(scene, camera);
    if (renderer) container.classList.add("ready");
  }
  return {
    resize,
    draw,
    dispose() {
      disposed = true;
      listeners.abort();
      const context = renderer;
      mac?.dispose();
      mac = undefined;
      environment?.dispose();
      environment = undefined;
      context?.dispose();
      context?.forceContextLoss();
      disposeScene(scene);
      canvas.remove();
      container.classList.remove("ready");
      root.classList.remove("spatial");
    },
  };
}
