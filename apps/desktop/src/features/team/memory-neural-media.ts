// Adapted from Neural Creator Dashboard 0.1.0 (MIT). See public/licenses/neural-creator-dashboard.txt.
import orbClip from "./neural-assets/orb.mp4?url";
import orbStill from "./neural-assets/orb.jpg?url";
import jellyClip from "./neural-assets/jellyfish.mp4?url";
import jellyStill from "./neural-assets/jellyfish.jpg?url";

type Context = CanvasRenderingContext2D;

// One decoder per clip, regardless of the number of visible memories.
function texture(orb: boolean, redraw: () => void) {
  const poster = new Image();
  poster.onload = redraw;
  poster.src = orb ? orbStill : jellyStill;
  const video = document.createElement("video");
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  const tile = document.createElement("canvas");
  const width = (tile.width = orb ? 768 : 288);
  const height = (tile.height = orb ? 768 : 216);
  const g = tile.getContext("2d");
  let stamp = -2;
  let branch = false;
  let playing = false;
  function play(enabled: boolean) {
    if (playing === enabled) return;
    playing = enabled;
    if (!enabled) return video.pause();
    if (!video.src) video.src = orb ? orbClip : jellyClip;
    void video.play().catch(() => {
      // Autoplay restrictions or unsupported codecs leave the poster in place.
    });
  }
  function frame(split: boolean) {
    if (!g) return;
    const ready = video.readyState >= 2 && video.videoWidth > 0 && !video.error;
    const source = ready ? video : poster;
    const w = ready ? video.videoWidth : poster.naturalWidth;
    const h = ready ? video.videoHeight : poster.naturalHeight;
    if (!w || !h) return;
    const next = ready ? video.currentTime : -1;
    if (stamp === next && split === branch) return tile;
    const ratio = Math.min(w / width, h / height);
    const sw = width * ratio,
      sh = height * ratio;
    g.clearRect(0, 0, width, height);
    g.save();
    g.filter = orb ? "brightness(.86) contrast(1.1)" : "saturate(.34) brightness(1.22)";
    g.drawImage(source, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, width, height);
    g.restore();
    g.save();
    g.globalCompositeOperation = "destination-in";
    g.translate(width * 0.5, height * (orb ? 0.5 : 0.46));
    g.scale(width * (orb ? 0.5 : 0.62), height * (orb ? 0.5 : 0.64));
    const mask = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    const edge = orb ? (split ? 0.24 : 0.58) : 0.55;
    mask.addColorStop(edge, "#000");
    mask.addColorStop(edge + (1 - edge) * 0.3, "#000d");
    mask.addColorStop(edge + (1 - edge) * 0.56, "#0008");
    mask.addColorStop(edge + (1 - edge) * 0.8, "#0003");
    mask.addColorStop(1, "#0000");
    g.fillStyle = mask;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
    stamp = next;
    branch = split;
    return tile;
  }
  function dispose() {
    poster.onload = null;
    play(false);
    video.removeAttribute("src");
    video.load();
  }
  return { play, frame, dispose };
}

const dust = Array.from({ length: 110 }, (_, i) => ({
  angle: i * 2.39996,
  speed: 0.035 + ((i * 37) % 100) * 0.0006,
  offset: (i * 0.618034) % 1,
  drift: (i % 2 ? 1 : -1) * (0.15 + (i % 7) * 0.05),
  size: 0.7 + (i % 5) * 0.32,
  opacity: 0.45 + (i % 3) * 0.25,
  color: ["#ecece8", "#e6cf98", "#c8cdd2", "#fff"][i % 4]!,
}));

export function createMemoryMedia(redraw: () => void) {
  const orb = texture(true, redraw),
    jelly = texture(false, redraw);
  function core(ctx: Context, r: number, t: number, split: boolean) {
    const clip = orb.frame(split);
    if (!clip) return false;
    const radius = r * (split ? 2.84 : 1.96) * (1 + 0.045 * Math.sin(t * 1.14));
    const light = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
    light.addColorStop(0, "#c4c5c166");
    light.addColorStop(0.3, "#babbb754");
    light.addColorStop(0.52, "#92938f2b");
    light.addColorStop(0.76, "#5657540b");
    light.addColorStop(1, "#3c3d3b00");
    ctx.fillStyle = light;
    ctx.fillRect(-radius, -radius, 2 * radius, 2 * radius);
    ctx.drawImage(clip, -r, -r, r * 2, r * 2);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const mote of dust) {
      const phase = (t * mote.speed + mote.offset) % 1;
      const distance = (r * (150 + phase * 340)) / 230;
      const angle = mote.angle + phase * mote.drift;
      ctx.globalAlpha =
        (split ? 1 : 0.42) * Math.pow(Math.sin(phase * Math.PI), 1.3) * mote.opacity;
      ctx.fillStyle = mote.color;
      ctx.beginPath();
      ctx.arc(
        Math.cos(angle) * distance,
        Math.sin(angle) * distance * 0.96,
        mote.size * 0.72,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
    return true;
  }
  function satellite(
    ctx: Context,
    r: number,
    t: number,
    i: number,
    active: boolean,
    side: boolean,
  ) {
    const clip = jelly.frame(false);
    if (!clip) return false;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.rotate(Math.sin(0.6 * t + i) * 0.095);
    ctx.scale(side ? 1 : -1, 1 + 0.038 * Math.cos(t * 1.4 + i));
    ctx.drawImage(clip, -r, -r * 0.75, r * 2, r * 1.5);
    if (active) ctx.drawImage(clip, -r, -r * 0.75, r * 2, r * 1.5);
    ctx.restore();
    return true;
  }
  return {
    core,
    satellite,
    play(enabled: boolean, hasNodes: boolean) {
      orb.play(enabled);
      jelly.play(enabled && hasNodes);
    },
    dispose() {
      orb.dispose();
      jelly.dispose();
    },
  };
}
