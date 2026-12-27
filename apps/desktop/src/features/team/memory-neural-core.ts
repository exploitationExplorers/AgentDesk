import { plane, ember, net, line, speck } from "./memory-neural-shaders";
import type { Finish } from "./memory-planet";
const tau = Math.PI * 2;
export function randomSequence(seed: number) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}
export function neuralBreath(t: number) {
  const phase = t % 6;
  const ease = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, x)));
  return phase < 2.6 ? ease(phase / 2.6) : 1 - ease((phase - 3.2) / 2.8);
}
// Both shells use the same topology throughout the cycle so their links never pop.
function geometry() {
  const random = randomSequence(1117),
    v: number[] = [],
    idx: number[] = [];
  function shell(count: number, k: number) {
    const pool: { q: number[]; cluster: number[] }[] = [];
    for (let i = 0; i < count; i++) {
      const z = ((i + random()) / count) * 2 - 1,
        phi = i * 2.399963 + random() * 0.14;
      const s = Math.sqrt(1 - z * z),
        r = 0.88 + 0.19 * random();
      const q = [s * r * Math.cos(phi), s * r * Math.sin(phi), r * z];
      const cluster = [v.length / 8];
      v.push(...q, random(), k, random(), 0, random());
      const groups = Math.floor(1 + Math.pow(random(), 2) * 6);
      for (let j = 0; j < groups; j++) {
        cluster.push(v.length / 8);
        v.push(...q.map((a) => a + (random() - 0.5) * 0.104), random(), k, random(), 0, random());
      }
      for (let j = 1; j < cluster.length; j++) idx.push(cluster[j - 1]!, cluster[j]!);
      pool.push({ q, cluster });
    }
    const one = (arr: number[]) => arr[Math.floor(arr.length * random())]!;
    for (const { q, cluster } of pool) {
      const near = pool
        .map((p) => [p, p.q.reduce((s, n, j) => s + (n - q[j]!) ** 2, 0)] as const)
        .sort((a, b) => a[1] - b[1]);
      for (let j = 1; j <= 6; j++) {
        const other = near[j]![0].cluster;
        if (j >= 4 && random() < 0.42) continue;
        idx.push(one(cluster), one(other));
        if (j < 4 && random() < 0.81) idx.push(one(cluster), one(other));
      }
    }
  }
  shell(270, 1);
  shell(268, 2);
  for (let i = 0; i < 630; i++) {
    const a = random() * tau,
      r = 0.16 + 0.56 * random();
    v.push(r * Math.sin(a), r * Math.cos(a), random() - 0.5, random(), 3, random(), 0, random());
  }
  return { v, idx };
}
let mesh: ReturnType<typeof geometry> | undefined;
function engine(gl: WebGL2RenderingContext) {
  function program(v: string, f: string) {
    const p = gl.createProgram();
    if (!p) throw Error("WebGL program allocation failed");
    for (const [type, src] of [
      [gl.VERTEX_SHADER, v],
      [gl.FRAGMENT_SHADER, f],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw Error("WebGL shader allocation failed");
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw Error(gl.getShaderInfoLog(shader) ?? "WebGL compile failed");
      gl.attachShader(p, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(p) ?? "WebGL link failed");
    const motion = gl.getUniformLocation(p, "motion"),
      pointer = gl.getUniformLocation(p, "pointer"),
      layer = gl.getUniformLocation(p, v === plane ? "pass" : "layer");
    return (l: number) => {
      gl.useProgram(p);
      gl.uniform4f(motion, ...scene);
      gl.uniform2f(pointer, ...lookAt);
      gl.uniform1f(layer, l);
    };
  }
  let scene: [number, number, number, number], lookAt: [number, number];
  const volume = program(plane, ember),
    links = program(net, line),
    dots = program(net, speck);
  const { v, idx } = (mesh ??= geometry());
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
  for (let i = 0; i < 2; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
  }
  gl.enable(gl.BLEND);
  return (t: number, yaw: number, finish: Finish, tilt: number) => {
    scene = [((t % 6) * tau) / 6, neuralBreath(t), yaw, +(finish === "porcelain")];
    lookAt = [0, tilt];
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    volume(0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    links(0);
    gl.drawElements(gl.LINES, idx.length, gl.UNSIGNED_SHORT, 0);
    dots(1);
    gl.drawArrays(gl.POINTS, 0, v.length / 8);
    gl.blendFunc(gl.ONE, gl.ONE);
    links(2);
    gl.drawElements(gl.LINES, idx.length, gl.UNSIGNED_SHORT, 0);
    dots(3);
    gl.drawArrays(gl.POINTS, 0, v.length / 8);
    volume(1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

// A private surface lets the existing 2D map keep its canvas and hit targets on GPU loss.
export function createNeuralCore() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 672;
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
  });
  if (!gl) return;
  const release = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  try {
    const render = engine(gl);
    return {
      release,
      draw(
        ctx: CanvasRenderingContext2D,
        r: number,
        finish: Finish,
        time: number,
        yaw: number,
        tilt: number,
      ) {
        if (gl.isContextLost()) return false;
        render(time, yaw, finish, tilt);
        const d = 1.55 * r;
        ctx.drawImage(canvas, -d, -d, 2 * d, 2 * d);
        return true;
      },
    };
  } catch {
    release();
    return;
  }
}
