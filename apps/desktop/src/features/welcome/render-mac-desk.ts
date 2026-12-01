import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  drawHomeScreen,
  homeCursor,
  makeCursor,
  pointCursor,
  recordingCursor,
  sessionCursor,
} from "./desk-display";
import { laneFor, mobileDeskX, runAcrossDesk, runBetweenMacChapters } from "./desk-choreography";
import {
  collaborationIndex,
  deskFrame,
  phoneIndex,
  scenes,
  tourPoints,
  type DeskJump,
} from "./showcase-scenes";
import modelUrl from "./previews/workdesk.glb?url";
import collaborationVideoUrl from "./previews/collaboration.mp4";

const maxPixelRatio = 2;
const maxCanvasPixels = 5_800_000;
const phoneScene = scenes[phoneIndex]!;

function demoImages(scene: (typeof scenes)[number]) {
  const points = tourPoints[scene.kind];
  return points?.[0]?.image
    ? points.map((point) => point.image!)
    : scene.kind === "laptop"
      ? []
      : [scene.kind === "phone" ? scenes[1].image : scene.image];
}

function image(url: string) {
  const img = new Image();
  img.src = url;
  return img.decode().then(() => img);
}

function paperTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 768;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f4efe4";
  ctx.fillRect(0, 0, 1024, 768);
  ctx.strokeStyle = "#dcd5c4";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 16; x < 1010; x += 24) {
    ctx.moveTo(x, 15);
    ctx.lineTo(x, 755);
  }
  for (let y = 16; y < 755; y += 24) {
    ctx.moveTo(16, y);
    ctx.lineTo(1010, y);
  }
  ctx.stroke();
  ctx.strokeStyle = "#b7ad99";
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 16, 992, 735);
  ctx.strokeRect(75, 257, 750, 385);
  ctx.strokeRect(655, 658, 329, 64);
  ctx.fillStyle = "#817767";
  ctx.font = "17px monospace";
  ctx.fillText("AgentDesk  /  WORKSPACE", 673, 698);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// A printed handoff sheet gives the travelling camera a landmark between devices.
function handoffSheet() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f2e9d4";
  ctx.fillRect(0, 0, 1024, 512);
  ctx.strokeStyle = "#9e9889";
  ctx.strokeRect(18, 18, 988, 476);
  ctx.fillStyle = "#6d7267";
  ctx.font = "24px monospace";
  ctx.fillText("AgentDesk   /   SESSION HANDOFF", 50, 77);
  ctx.font = "18px monospace";
  ctx.setLineDash([6, 8]);
  ctx.beginPath();
  ctx.moveTo(126, 249);
  ctx.lineTo(890, 249);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const [i, label] of ["SESSION", "RUN", "REVIEW"].entries()) {
    const x = 100 + 345 * i;
    ctx.fillStyle = "#e4e1d2";
    ctx.fillRect(x, 190, 143, 118);
    ctx.strokeRect(x, 190, 143, 118);
    ctx.fillStyle = "#657869";
    ctx.fillText(`0${i + 1}`, x + 14, 220);
    ctx.fillText(label, x + 14, 281);
  }
  ctx.fillText("FIG. 02    DESKTOP  /  MOBILE", 50, 451);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function laptopCorners(model: THREE.Object3D) {
  const corners: THREE.Vector3[] = [];
  model.updateMatrixWorld(true);
  for (const name of ["base", "surface-4"]) {
    const mesh = model.getObjectByName(name) as THREE.Mesh;
    mesh.geometry.computeBoundingBox();
    const { min, max } = mesh.geometry.boundingBox!;
    for (const x of [min.x, max.x]) {
      for (const y of [min.y, max.y]) {
        for (const z of [min.z, max.z]) corners.push(mesh.localToWorld(new THREE.Vector3(x, y, z)));
      }
    }
  }
  return corners;
}

export async function mountMacDesk(host: HTMLElement, signal: AbortSignal) {
  const urls = scenes.map(demoImages);
  const [bytes, decoded] = await Promise.all([
    fetch(modelUrl, { signal }).then((r) => {
      if (!r.ok) throw Error("Missing desk model");
      return r.arrayBuffer();
    }),
    Promise.all([...new Set(urls.flat())].map(async (url) => [url, await image(url)] as const)),
  ]);
  const previews = new Map(decoded);
  signal.throwIfAborted();
  const { scene: model } = await new GLTFLoader().parseAsync(bytes, "");
  const resources = new Set<THREE.Material | THREE.Texture | THREE.BufferGeometry>();
  const track = <T extends THREE.Material | THREE.Texture | THREE.BufferGeometry>(value: T) => {
    resources.add(value);
    return value;
  };
  const crew: { bot: THREE.Object3D; lane: number }[] = [];
  model.traverse((obj: THREE.Object3D) => {
    if (!(obj instanceof THREE.Mesh)) return;
    track(obj.geometry);
    for (const material of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      track(material);
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) track(value);
    }
    obj.castShadow = true;
    obj.receiveShadow = true;
    const lane = laneFor(obj.name);
    if (lane !== -1) crew.push({ bot: obj, lane });
  });
  const releaseModel = () => {
    for (const resource of resources) resource.dispose();
  };
  if (signal.aborted) {
    releaseModel();
    return () => {};
  }
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
    });
  } catch (error) {
    releaseModel();
    throw error;
  }
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.add(model, new THREE.HemisphereLight(0xfefeff, 0xd5d1c9, 1.35));
  const sun = new THREE.DirectionalLight(0xfffbf5, 1.65);
  sun.position.set(-28, 55, 22);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 3.5;
  Object.assign(sun.shadow.camera, { left: -52, right: 40, top: 54, bottom: -42, far: 150 });
  sun.shadow.normalBias = 0.055;
  sun.shadow.intensity = 0.48;
  sun.shadow.bias = -0.00016;
  scene.add(sun, sun.target);
  const paper = new THREE.Mesh(
    track(new THREE.PlaneGeometry(45, 35)),
    track(new THREE.MeshStandardMaterial({ map: track(paperTexture()), roughness: 1 })),
  );
  paper.rotation.x = -Math.PI / 2;
  paper.rotation.z = -0.025;
  paper.position.set(0, -0.09, 2);
  paper.receiveShadow = true;
  scene.add(paper);
  const sheet = new THREE.Mesh(
    track(new THREE.PlaneGeometry(24, 12)),
    track(new THREE.MeshStandardMaterial({ map: track(handoffSheet()), roughness: 1 })),
  );
  sheet.rotation.set(-Math.PI / 2, 0, -0.085);
  sheet.position.set(32, -0.075, -6);
  sheet.receiveShadow = true;
  scene.add(sheet);
  const floor = new THREE.Mesh(
    track(new THREE.PlaneGeometry(180, 180)),
    track(new THREE.ShadowMaterial({ opacity: 0.13 })),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.13;
  floor.receiveShadow = true;
  scene.add(floor);
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  // The exported desk contains the chassis meshes but omits their studio reflections.
  const studio = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const reflections = pmrem.fromScene(studio, 0.04, 0.1, 100, { size: 128 });
  studio.dispose();
  pmrem.dispose();
  for (const [name, metalness, roughness, envMapIntensity] of [
    ["base", 0.4, 0.43, 0.54],
    ["keys", 0.03, 0.66, 0.18],
    ["surface-2", 0.3, 0.39, 0.55], // trackpad
    ["surface-3", 0.3, 0.42, 0.46], // hinge
    ["surface-4", 0.55, 0.34, 0.72], // lid
    ["surface-8", 0.4, 0.21, 0.55], // camera lens
  ] as const) {
    const piece = model.getObjectByName(name) as THREE.Mesh;
    const material = piece.material as THREE.MeshStandardMaterial;
    Object.assign(material, { metalness, roughness, envMapIntensity, envMap: reflections.texture });
    if (material.map) material.map.anisotropy = anisotropy;
  }
  model.getObjectByName("keys")!.castShadow = false;
  const trackpad = model.getObjectByName("surface-2") as THREE.Mesh;
  const trackpadFinish = trackpad.material as THREE.MeshStandardMaterial;
  Object.assign(trackpadFinish, { transparent: true, opacity: 0.55, depthWrite: false });
  trackpad.castShadow = false;
  const glass = model.getObjectByName("surface-5") as THREE.Mesh;
  glass.material = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x090b0e,
      roughness: 0.28,
      clearcoat: 0.35,
      clearcoatRoughness: 0.31,
      envMap: reflections.texture,
      envMapIntensity: 0.34,
    }),
  );
  glass.castShadow = false;
  glass.receiveShadow = false;
  const screenTexture = <T extends THREE.Texture>(texture: T) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
    return track(texture);
  };
  const homeScreen = screenTexture(drawHomeScreen());
  const cursorMap = { value: screenTexture(makeCursor()) };
  const cursorAt = { value: new THREE.Vector2() };
  const cursorOpacity = { value: 0 };
  const cursorClick = { value: 0 };
  const homeActivity = { value: 0 };
  const homeWeight = { value: 0 };
  const textures = new Map<string, THREE.Texture>();
  const screens = urls.map((chapter) =>
    chapter.map((url) => {
      let texture = textures.get(url);
      if (!texture) {
        texture = screenTexture(new THREE.Texture(previews.get(url)!));
        textures.set(url, texture);
      }
      return texture;
    }),
  );
  const sessionSearch = screens[scenes.findIndex((chapter) => chapter.kind === "sessions")]![1]!;
  const nextScreen = { value: homeScreen as THREE.Texture };
  const screenMix = { value: 0 };
  const mapIsVideo = { value: false };
  const nextIsVideo = { value: false };
  const mapFit = { value: new THREE.Vector2(1, 1) };
  const nextFit = { value: new THREE.Vector2(1, 1) };
  const screenAspect = 29.9 / Math.hypot(18.75748, 5.02605);
  function fitScreen(texture: THREE.Texture, fit: THREE.Vector2) {
    const image = texture.image as HTMLImageElement | HTMLCanvasElement | HTMLVideoElement;
    const ratio =
      (image instanceof HTMLVideoElement
        ? image.videoWidth / image.videoHeight
        : image.width / image.height) / screenAspect;
    fit.set(Math.max(1, 1 / ratio), Math.max(1, ratio));
  }
  const screenMaterial = track(new THREE.MeshBasicMaterial({ map: homeScreen, toneMapped: false }));
  screenMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.nextScreen = nextScreen;
    shader.uniforms.screenMix = screenMix;
    shader.uniforms.mapIsVideo = mapIsVideo;
    shader.uniforms.nextIsVideo = nextIsVideo;
    shader.uniforms.mapFit = mapFit;
    shader.uniforms.nextFit = nextFit;
    shader.uniforms.cursorMap = cursorMap;
    shader.uniforms.cursorAt = cursorAt;
    shader.uniforms.cursorOpacity = cursorOpacity;
    shader.uniforms.cursorClick = cursorClick;
    shader.uniforms.homeActivity = homeActivity;
    shader.uniforms.homeWeight = homeWeight;
    // Blend the original textures on the GPU without resampling them into a canvas on scroll.
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <map_pars_fragment>",
        `#include <map_pars_fragment>
        uniform sampler2D nextScreen;
        uniform float screenMix;
        uniform bool mapIsVideo;
        uniform bool nextIsVideo;
        uniform vec2 mapFit;
        uniform vec2 nextFit;
        uniform sampler2D cursorMap;
        uniform vec2 cursorAt;
        uniform float cursorOpacity;
        uniform float cursorClick;
        uniform float homeActivity;
        uniform float homeWeight;
        vec4 preview(sampler2D panel, vec2 uv, vec2 fit, bool isVideo) {
          vec2 coord = (uv - 0.5) * fit + 0.5;
          if (any(lessThan(coord, vec2(0.0))) || any(greaterThan(coord, vec2(1.0)))) {
            return vec4(0.009, 0.012, 0.018, 1.0);
          }
          vec4 pixel = texture2D(panel, coord);
          return isVideo ? sRGBTransferEOTF(pixel) : pixel;
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `vec4 current = preview(map, vMapUv, mapFit, mapIsVideo);
        if (screenMix > 0.0) current = mix(current, preview(nextScreen, vMapUv, nextFit, nextIsVideo), screenMix);
        vec2 screenPoint = vec2(vMapUv.x, 1.0 - vMapUv.y);
        if (screenPoint.x > 0.416 && screenPoint.x < 0.416 + 0.498 * homeActivity &&
            screenPoint.y > 0.768 && screenPoint.y < 0.780) {
          current.rgb = mix(current.rgb, vec3(0.12, 0.42, 0.29), homeWeight);
        }
        if (cursorOpacity > 0.0) {
          vec2 delta = (screenPoint - cursorAt) * vec2(1.54, 1.0);
          float distance = length(delta);
          float ring = 1.0 - smoothstep(0.001, 0.004, abs(distance - (0.012 + 0.024 * cursorClick)));
          current.rgb = mix(current.rgb, vec3(0.31, 0.80, 0.58), ring * cursorOpacity * (1.0 - cursorClick));
          vec2 cursorUV = delta / 0.065 + vec2(0.09, 0.08);
          if (all(greaterThanEqual(cursorUV, vec2(0.0))) && all(lessThanEqual(cursorUV, vec2(1.0)))) {
            vec4 pointer = texture2D(cursorMap, vec2(cursorUV.x, 1.0 - cursorUV.y));
            current.rgb = mix(current.rgb, pointer.rgb, pointer.a * cursorOpacity);
          }
        }
        diffuseColor *= current;`,
      );
  };
  const display = model.getObjectByName("mac-screen") as THREE.Mesh;
  display.material = screenMaterial;
  // Keep the panel, notch and lens in separate layers along the tilted lid's normal.
  const lidNormal = new THREE.Vector3().fromBufferAttribute(display.geometry.attributes.normal!, 0);
  for (const [name, clearance] of [
    ["mac-screen", 0.016],
    ["surface-7", 0.026],
    ["surface-8", 0.039],
  ] as const) {
    const piece = model.getObjectByName(name)!;
    piece.position.addScaledVector(lidNormal, clearance);
    piece.castShadow = false;
  }
  const corners = laptopCorners(model);
  const projected = new THREE.Vector3();
  const pointerFit = new THREE.Vector2();
  // Keep a tight depth range so the inset materials stay stable throughout the orbit.
  const camera = new THREE.PerspectiveCamera(25, 1, 26, 200);
  const stage = host.closest<HTMLElement>(".tour-stage");
  let raf = 0;
  let visible = false;
  let previousFrame = 0;
  let previousProgress = -1;
  let scrollDirection = 1;
  let t = 0;
  let width = 1;
  let height = 1;
  let projectionHeight = 1;
  let phoneWidth = 40;
  let phoneHeight = 28;
  let displayed: THREE.Texture | undefined;
  let incoming: THREE.Texture | undefined;
  let demoChangedAt = 0;
  let lastJump: string | undefined;
  let jump: DeskJump | undefined;
  const resize = new ResizeObserver(() => {
    width = host.clientWidth;
    height = host.clientHeight;
    if (!width || !height) return;
    projectionHeight = (Math.min(width * 0.523, height * 0.86) * 1.86) / 1.45;
    const phone = stage?.querySelector<HTMLElement>(".object-phone");
    if (phone) {
      const unitsPerPixel =
        (2 * phoneScene.camera.radius * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) /
        projectionHeight;
      phoneWidth = phone.offsetWidth * unitsPerPixel;
      phoneHeight = phone.offsetHeight * unitsPerPixel;
    }
    // The camera covers the whole desk, but only the visible stage allocates backing pixels.
    const pixelRatio = Math.min(
      devicePixelRatio,
      maxPixelRatio,
      Math.sqrt(maxCanvasPixels / (width * height)),
    );
    renderer.setDrawingBufferSize(width, height, pixelRatio);
  });
  resize.observe(host);

  let video: HTMLVideoElement | undefined;
  let videoTexture: THREE.VideoTexture | undefined;
  let playing = false;
  function setRecordingPlayback(play: boolean) {
    if (play === playing) return;
    playing = play;
    if (!play) {
      video?.pause();
      return;
    }
    if (!video) {
      const recording = document.createElement("video");
      recording.hidden = true;
      recording.muted = true;
      recording.playsInline = true;
      recording.loop = true;
      recording.src = collaborationVideoUrl;
      host.append(recording);
      video = recording;
    }
    // Keep the still if the browser cannot play the recording.
    void video.play().catch(() => {});
  }

  function selectedScreen(index: number) {
    if (index === 0) return homeScreen;
    if (index === collaborationIndex && videoTexture) return videoTexture;
    // The handset has its own display. The Mac keeps the editor preview on the way there.
    const laptopIndex = index === phoneIndex ? phoneIndex - 1 : index;
    const chapter = scenes[laptopIndex]!;
    const selected = Number(stage?.getAttribute(`data-demo-${chapter.kind}`) ?? 0);
    return screens[laptopIndex]![selected] ?? screens[laptopIndex]![0]!;
  }

  function render(now: number) {
    raf = 0;
    if (!visible || document.hidden || signal.aborted) return;
    raf = requestAnimationFrame(render);
    const progress = Number(stage?.dataset.deskProgress ?? 0);
    setRecordingPlayback(stage?.hasAttribute("data-play-collaboration") === true);
    if (!videoTexture && video && !video.paused && video.readyState >= video.HAVE_CURRENT_DATA) {
      videoTexture = screenTexture(new THREE.VideoTexture(video));
    }
    const changed = progress !== previousProgress;
    // Follow scroll at display cadence. Idle hops only need about 30 updates per second.
    if (!changed && now - previousFrame < 30) return;
    t += Math.min((now - previousFrame) / 1000, 0.05);
    previousFrame = now;
    if (changed && previousProgress >= 0) scrollDirection = Math.sign(progress - previousProgress);
    previousProgress = progress;
    const route = stage?.dataset.deskJump;
    if (route !== lastJump) {
      lastJump = route;
      const [from, to] = route?.split(":").map(Number) ?? [];
      jump = from !== undefined && to !== undefined ? { from, to } : undefined;
    }
    const {
      from: chapter,
      to: next,
      phase: fraction,
      mix: blend,
      open: crossing,
      travel,
      side,
    } = deskFrame(progress, jump);
    const direction = chapter % 2 === 0 ? -1 : 1;
    const from = scenes[chapter]!.camera;
    const to = scenes[next]!.camera;
    const phoneHandoff = !jump && (chapter === phoneIndex - 1 || chapter === phoneIndex);
    const overhead = THREE.MathUtils.smoothstep(travel, 0.22, 0.96);
    const mac = chapter === phoneIndex - 1 ? from : to;
    const pose = phoneHandoff ? phoneScene.camera : to;
    const source = phoneHandoff ? mac : from;
    const motion = phoneHandoff ? overhead : blend;
    const radius =
      THREE.MathUtils.lerp(source.radius, pose.radius, motion) +
      (phoneHandoff ? 23 : 14) * crossing;
    const pitch = THREE.MathUtils.lerp(source.pitch, pose.pitch, motion) + 0.08 * crossing;
    const yaw = THREE.MathUtils.lerp(source.yaw, pose.yaw, motion) + direction * 0.19 * crossing;
    const targetHeight = THREE.MathUtils.lerp(source.targetHeight, pose.targetHeight, motion);
    const center = THREE.MathUtils.lerp(
      0.725 - 0.45 * side,
      0.5,
      (phoneHandoff ? 0.28 : 0.16) * crossing,
    );
    const targetX = mobileDeskX * travel;
    const targetZ = THREE.MathUtils.lerp(-4.5, -2, travel);
    camera.position.set(
      targetX + Math.sin(yaw) * Math.cos(pitch) * radius,
      targetHeight + Math.sin(pitch) * radius,
      targetZ + Math.cos(yaw) * Math.cos(pitch) * radius,
    );
    camera.lookAt(targetX, targetHeight, targetZ);
    camera.updateMatrixWorld();
    camera.setViewOffset(
      width,
      projectionHeight,
      0,
      (projectionHeight - height) / 2,
      width,
      height,
    );
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const vertex of corners) {
      projected.copy(vertex).project(camera);
      left = Math.min(left, (projected.x * width) / 2);
      right = Math.max(right, (projected.x * width) / 2);
      top = Math.min(top, (-projected.y * height) / 2);
      bottom = Math.max(bottom, (-projected.y * height) / 2);
    }
    const fit = Math.min(
      1.24,
      (width * (0.49 + 0.08 * crossing)) / (right - left),
      (height - 165) / (bottom - top),
    );
    const macFraming = 1 - THREE.MathUtils.smoothstep(travel, 0.12, 0.64);
    const scale = THREE.MathUtils.lerp(1, fit, macFraming);
    camera.setViewOffset(
      width * scale,
      projectionHeight * scale,
      width * (scale / 2 - center) + ((left + right) * scale * macFraming) / 2,
      (projectionHeight * scale) / 2 -
        height * THREE.MathUtils.lerp(0.53, 0.495, macFraming) +
        ((top + bottom) * scale * macFraming) / 2,
      width,
      height,
    );
    sun.position.x = -28 + targetX;
    sun.target.position.x = targetX;
    for (const { bot, lane } of crew) {
      if (jump) runBetweenMacChapters(bot, lane, jump, fraction, t, scrollDirection);
      else runAcrossDesk(bot, lane, progress, t, phoneWidth, phoneHeight, scrollDirection);
    }
    const chapterMix = THREE.MathUtils.smoothstep(fraction, 0.35, 0.68);
    const fromScreen = selectedScreen(chapter);
    const toScreen = selectedScreen(next);
    const transitionMix = fromScreen === toScreen ? 0 : chapterMix;
    const selected = selectedScreen(fraction < 0.5 ? chapter : next);
    if (changed || !displayed) {
      displayed = selected;
      incoming = selected;
      screenMaterial.map = fromScreen;
      nextScreen.value = toScreen;
      screenMix.value = transitionMix;
    } else if (fraction < 0.18 || fraction > 0.82) {
      if (incoming !== selected) {
        displayed = incoming ?? selected;
        incoming = selected;
        demoChangedAt = t;
      }
      screenMaterial.map = displayed;
      nextScreen.value = selected;
      screenMix.value =
        displayed === selected ? 0 : THREE.MathUtils.smoothstep(t - demoChangedAt, 0, 0.28);
      if (screenMix.value >= 1) displayed = selected;
    } else {
      screenMaterial.map = fromScreen;
      nextScreen.value = toScreen;
      screenMix.value = transitionMix;
    }
    // Three uploads stills as sRGB textures; video needs decoding before the blend.
    mapIsVideo.value = screenMaterial.map === videoTexture;
    nextIsVideo.value = nextScreen.value === videoTexture;
    fitScreen(screenMaterial.map, mapFit.value);
    fitScreen(nextScreen.value, nextFit.value);
    const weight = (texture: THREE.Texture | undefined) =>
      (screenMaterial.map === texture ? 1 - screenMix.value : 0) +
      (nextScreen.value === texture ? screenMix.value : 0);
    homeWeight.value = weight(homeScreen);
    const homeTime = (t % 7) / 7;
    homeActivity.value = Math.min(1, homeTime * 1.4);
    const videoWeight = videoTexture ? weight(videoTexture) : 0;
    const recording =
      videoWeight > 0.5 && video && Number.isFinite(video.duration) ? video : undefined;
    const searchWeight = weight(sessionSearch);
    const search = searchWeight > 0.5;
    const cursorTime = recording
      ? recording.currentTime / recording.duration
      : search
        ? (t % 6) / 6
        : homeTime;
    const cursorTexture = recording ? videoTexture! : search ? sessionSearch : homeScreen;
    pointCursor(
      recording ? recordingCursor : search ? sessionCursor : homeCursor,
      cursorTime,
      cursorAt.value,
    );
    fitScreen(cursorTexture, pointerFit);
    cursorAt.value.subScalar(0.5).divide(pointerFit).addScalar(0.5);
    cursorOpacity.value = weight(cursorTexture) ** 2;
    const click = cursorTime - (recording ? 0.83 : search ? 0.71 : 0.44);
    cursorClick.value = click < 0 ? 1 : Math.min(1, click / 0.1);
    renderer.render(scene, camera);
    if (!host.hasAttribute("data-rendered")) host.setAttribute("data-rendered", "");
  }
  function schedule() {
    cancelAnimationFrame(raf);
    if (visible && !document.hidden) {
      previousFrame = performance.now();
      raf = requestAnimationFrame(render);
    } else {
      setRecordingPlayback(false);
    }
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = !!entry?.isIntersecting;
    schedule();
  });
  observer.observe(host);
  document.addEventListener("visibilitychange", schedule);
  const lost = (event: Event) => {
    event.preventDefault();
    host.removeAttribute("data-rendered");
    visible = false;
    setRecordingPlayback(false);
    cancelAnimationFrame(raf);
  };
  renderer.domElement.addEventListener("webglcontextlost", lost);
  host.append(renderer.domElement);
  return () => {
    observer.disconnect();
    resize.disconnect();
    document.removeEventListener("visibilitychange", schedule);
    cancelAnimationFrame(raf);
    renderer.domElement.removeEventListener("webglcontextlost", lost);
    renderer.domElement.remove();
    host.removeAttribute("data-rendered");
    setRecordingPlayback(false);
    if (video) {
      video.removeAttribute("src");
      video.load();
      video.remove();
    }
    sun.shadow.map?.dispose();
    reflections.dispose();
    releaseModel();
    renderer.dispose();
    renderer.forceContextLoss();
  };
}
