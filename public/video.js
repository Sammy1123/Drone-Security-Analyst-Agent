// Real footage: sample frames, describe each with a vision model, feed the same agent.
import { Agent } from './src/agent.js';
import { FrameStore } from './src/store.js';
import { Analyst } from './src/qa.js';
import { describeImage } from './src/llm.js';
import { outline } from './draw.js';

// A clip has no drone telemetry, so the picture itself becomes the "site".
const VIDEO_SITE = {
  name: 'Uploaded clip', width: 128, height: 72, nightStart: 22, nightEnd: 5, dock: [64, 36],
  showSeconds: true, speeds: { person: 14, bicycle: 25 }, // picture units per second
  zones: [
    { id: 'left', name: 'left side', rect: [0, 0, 43, 72], risk: 0, aliases: [] },
    { id: 'centre', name: 'centre', rect: [43, 0, 85, 72], risk: 0, aliases: [] },
    { id: 'right', name: 'right side', rect: [85, 0, 128, 72], risk: 0, aliases: [] },
  ],
};
const TEL = { x: 64, y: 36, alt: 0, heading: 0, gimbalPitch: -90, battery: null, sortie: 1, fullView: true, project: (u, v) => [u / 10, 72 - v / 10] };
export const SAMPLE = 'https://raw.githubusercontent.com/intel-iot-devkit/sample-videos/master/person-bicycle-car-detection.mp4';
const KEEP = { person: 'person', car: 'car', truck: 'truck', bus: 'bus', motorcycle: 'motorcycle', bicycle: 'bicycle', dog: 'dog', cat: 'cat' };
const MAX_FRAMES = 40;

const script = (src) => new Promise((ok, fail) => {
  document.head.append(Object.assign(document.createElement('script'), { src, onload: ok, onerror: () => fail(new Error('the detector could not be downloaded.')) }));
});
let detector;
async function loadDetector(status) {
  if (detector) return detector;
  status('Loading the detector.');
  await script('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js');
  await script('https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js');
  return (detector = await window.cocoSsd.load({ base: 'mobilenet_v2' }));
}

// Name the paint colour from the middle of the box. Crude, but enough to tell vehicles apart.
function colourOf(ctx, { xmin, ymin, xmax, ymax }) {
  const w = xmax - xmin, h = ymax - ymin;
  const { data } = ctx.getImageData(xmin + w * 0.3, ymin + h * 0.3, Math.max(1, w * 0.4), Math.max(1, h * 0.4));
  const votes = {};
  for (let i = 0; i < data.length; i += 16) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const max = Math.max(r, g, b), min = Math.min(r, g, b), sat = max ? (max - min) / max : 0;
    let name;
    if (sat < 0.25) name = max > 185 ? 'white' : max > 75 ? 'grey' : 'black';
    else if (max < 55) name = 'black';
    else if (r === max) name = g > b * 1.6 && g > r * 0.7 ? 'yellow' : 'red';
    else name = b === max ? 'blue' : 'green';
    votes[name] = (votes[name] ?? 0) + 1;
  }
  return Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0];
}

async function detect(canvas, ctx, status) {
  const run = await loadDetector(status);
  const found = (await run.detect(canvas, 12, 0.45)).map(({ class: label, bbox: [x, y, w, h] }) => ({
    label, box: { xmin: Math.max(0, x), ymin: Math.max(0, y), xmax: Math.min(canvas.width, x + w), ymax: Math.min(canvas.height, y + h) },
  }));
  const parts = [];
  const seen = [];
  for (const { label, box } of found.filter((f) => KEEP[f.label])) {
    const c = [Math.round((box.xmin + box.xmax) / 2), Math.round((box.ymin + box.ymax) / 2)];
    const vehicle = ['car', 'truck', 'bus', 'motorcycle'].includes(label);
    const name = vehicle ? `${colourOf(ctx, box)} ${KEEP[label]}` : KEEP[label];
    parts.push(`${name} in view [${c}]`);
    seen.push({ name, box });
  }
  for (const { name, box } of seen) outline(ctx, name, box.xmin, box.ymin, box.xmax - box.xmin, box.ymax - box.ymin);
  return parts.join('; ') || 'no people or vehicles in view';
}

const seek = (video, t) => new Promise((ok, fail) => {
  video.addEventListener('seeked', ok, { once: true });
  video.addEventListener('error', () => fail(new Error('This video cannot be decoded.')), { once: true });
  video.currentTime = t;
});

export async function analyseVideo({ blob, canvas, engine, SQL, status, onFrame, stopped }) {
  const video = document.createElement('video');
  video.muted = true;
  video.src = URL.createObjectURL(blob);
  await new Promise((ok, fail) => {
    video.onloadeddata = ok;
    video.onerror = () => fail(new Error('This file is not a video the browser can play. Try an MP4 (H.264).'));
  });
  const store = new FrameStore(SQL);
  const agent = new Agent({ site: VIDEO_SITE, store, params: { loiterSeconds: 20 } });
  const analyst = new Analyst(agent, store);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  canvas.hidden = false;
  const n = Math.min(MAX_FRAMES, Math.max(1, Math.floor(video.duration)));
  const step = Math.max(1, video.duration / n);
  for (let i = 0; i < n && !stopped(); i++) {
    await seek(video, Math.min(i * step, video.duration - 0.05));
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    let caption;
    if (engine === 'model') {
      caption = (await describeImage(canvas.toDataURL('image/jpeg', 0.6))).trim();
    } else caption = await detect(canvas, ctx, status);
    const result = agent.ingest({ id: i + 1, t: 12 * 3600 + Math.round(i * step), telemetry: TEL, caption });
    status(`Frame ${i + 1} of ${n}, at ${Math.round(i * step)} s: ${caption.replace(/ ?\[.*?\]/g, '')}`);
    onFrame({ agent, analyst, result, canvas });
    await new Promise((r) => setTimeout(r));
  }
  URL.revokeObjectURL(video.src);
  return { agent, analyst };
}
