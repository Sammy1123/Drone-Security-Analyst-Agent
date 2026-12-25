// Canvas rendering: site plan, synthetic camera frame, day timeline.
import { footprint, pixelToGround, CAMERA } from './src/geo.js';
import { SORTIES } from './src/sim.js';

export const SEV_COLOUR = { critical: '#b3261e', high: '#a8480c', medium: '#7a5b00' };
const BLIND_AFTER = 300;
const FONT = 'Barlow, system-ui, sans-serif';

// Fixed structures, in site metres: [x0, y0, x1, y1, colour]
const ROADS = [[112, 0, 128, 92], [44, 72, 200, 86], [184, 72, 198, 100]];
const BUILDINGS = [[24, 82, 66, 98], [164, 118, 216, 134], [88, 114, 100, 138], [140, 96, 154, 134]];
const inside = ([a, b, c, d], x, y) => x >= a && x <= c && y >= b && y <= d;

function groundColour(x, y) {
  if (x < 0 || y < 0 || x > 240 || y > 160) return y < 0 && y > -16 ? [140, 146, 150] : [150, 164, 138];
  if (BUILDINGS.some((b) => inside(b, x, y))) return [112, 124, 134];
  if (ROADS.some((r) => inside(r, x, y))) return [186, 190, 192];
  if (inside([160, 35, 225, 75], x, y)) return Math.abs((x - 160) % 8) < 0.7 && y > 42 ? [240, 240, 240] : [170, 176, 180];
  if (inside([85, 110, 125, 142], x, y)) return [214, 200, 168];
  if (y > 156) return [120, 110, 96];
  return [196, 208, 186];
}

let hatch;
function hatchPattern(ctx) {
  if (hatch) return hatch;
  const c = document.createElement('canvas');
  c.width = c.height = 14;
  const g = c.getContext('2d');
  g.strokeStyle = 'rgba(70,90,102,.55)';
  g.lineWidth = 2.5;
  g.beginPath();
  for (const o of [-14, 0, 14]) { g.moveTo(o, 14); g.lineTo(o + 14, 0); }
  g.stroke();
  return (hatch = ctx.createPattern(c, 'repeat'));
}

function icon(ctx, cls, x, y, colour) {
  ctx.fillStyle = colour;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  if (cls === 'person') ctx.arc(x, y, 9, 0, 7);
  else if (cls === 'smoke') { ctx.moveTo(x, y - 14); ctx.lineTo(x + 13, y + 10); ctx.lineTo(x - 13, y + 10); ctx.closePath(); }
  else ctx.rect(x - 14, y - 9, 28, 18);
  ctx.stroke();
  ctx.fill();
}

function tag(ctx, text, x, y, colour = '#17252f') {
  ctx.font = `600 19px ${FONT}`;
  const w = ctx.measureText(text).width + 12;
  const left = Math.min(Math.max(x - w / 2, 2), ctx.canvas.width - w - 2);
  ctx.fillStyle = 'rgba(255,255,255,.93)';
  ctx.fillRect(left, y - 13, w, 26);
  ctx.fillStyle = colour;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + 6, y + 1);
}

export function drawMap(canvas, { site, snap, trail }) {
  const ctx = canvas.getContext('2d');
  const k = canvas.width / site.width;
  const X = (x) => x * k, Y = (y) => canvas.height - y * k;
  const rect = ([x0, y0, x1, y1]) => [X(x0), Y(y1), (x1 - x0) * k, (y1 - y0) * k];
  ctx.fillStyle = '#eaf0e6';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const r of ROADS) { ctx.fillStyle = '#d6dadc'; ctx.fillRect(...rect(r)); }
  for (const b of BUILDINGS) { ctx.fillStyle = '#93a3ae'; ctx.fillRect(...rect(b)); }

  // The fog: how long since each cell was last in view.
  const { cells, seen, frame } = snap;
  cells.forEach((c, i) => {
    const age = frame.t - seen[i];
    if (age <= 5) return;
    const r = rect([c.x - 5, c.y - 5, c.x + 5, c.y + 5]);
    ctx.fillStyle = `rgba(105,126,138,${0.1 + 0.32 * Math.min(age / BLIND_AFTER, 1)})`;
    ctx.fillRect(...r);
    if (age >= BLIND_AFTER) { ctx.fillStyle = hatchPattern(ctx); ctx.fillRect(...r); }
  });

  ctx.lineWidth = 2;
  for (const z of site.zones) {
    if (z.id === 'yard') continue;
    ctx.strokeStyle = z.restricted ? '#8c3a2f' : '#4a6472';
    ctx.setLineDash(z.restricted ? [10, 7] : []);
    ctx.strokeRect(...rect(z.rect));
    ctx.setLineDash([]);
    ctx.font = `600 20px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const [x, y] = rect(z.rect);
    const label = z.name[0].toUpperCase() + z.name.slice(1) + (z.restricted ? ' (restricted)' : '');
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.fillRect(x + 3, y + 3, ctx.measureText(label).width + 10, 25);
    ctx.fillStyle = z.restricted ? '#7d2c22' : '#2b4350';
    ctx.fillText(label, x + 8, y + 6);
  }

  const tel = frame.telemetry;
  if (trail.length > 1) {
    ctx.strokeStyle = 'rgba(11,85,112,.45)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    trail.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](X(p.x), Y(p.y)));
    ctx.stroke();
  }
  const fp = footprint(tel).filter(Boolean);
  ctx.beginPath();
  fp.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](X(x), Y(y)));
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,.35)';
  ctx.fill();
  ctx.strokeStyle = '#0b5570';
  ctx.lineWidth = 4;
  ctx.stroke();

  for (const e of snap.entities) {
    icon(ctx, e.cls, X(e.x), Y(e.y), e.severity ? SEV_COLOUR[e.severity] : '#33566a');
    tag(ctx, e.age > 60 ? `${e.label}, ${Math.round(e.age / 60)} min ago` : e.label, X(e.x), Y(e.y) + (e.y < 12 ? -26 : 28), e.severity ? SEV_COLOUR[e.severity] : undefined);
  }

  ctx.save();
  ctx.translate(X(tel.x), Y(tel.y));
  ctx.rotate((tel.heading * Math.PI) / 180);
  ctx.strokeStyle = '#0b5570';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-13, -13); ctx.lineTo(13, 13); ctx.moveTo(13, -13); ctx.lineTo(-13, 13);
  ctx.stroke();
  for (const [a, b] of [[-13, -13], [13, -13], [-13, 13], [13, 13]]) { ctx.beginPath(); ctx.arc(a, b, 7, 0, 7); ctx.fill(); ctx.stroke(); }
  ctx.fillStyle = '#0b5570';
  ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(7, 6); ctx.lineTo(-7, 6); ctx.fill();
  ctx.restore();
}

const small = document.createElement('canvas');
small.width = 160;
small.height = 90;

export function drawCamera(canvas, snap, night) {
  const g = small.getContext('2d');
  const img = g.createImageData(160, 90);
  const step = CAMERA.width / 160;
  const dim = night ? 0.42 : 1;
  for (let v = 0, i = 0; v < 90; v++) {
    for (let u = 0; u < 160; u++, i += 4) {
      const p = pixelToGround(u * step, v * step, snap.frame.telemetry);
      const c = p ? groundColour(p[0], p[1]) : [180, 200, 215];
      const n = ((u * 73 + v * 151) % 13) - 6; // grain
      img.data[i] = (c[0] + n) * dim; img.data[i + 1] = (c[1] + n) * dim; img.data[i + 2] = (c[2] + n) * (night ? 0.55 : 1); img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
  boxes(ctx, snap.detections, canvas.width / CAMERA.width);
}

export function boxes(ctx, detections, k) {
  for (const d of detections) {
    if (!d.pixel) continue;
    const [u, v] = d.pixel.map((p) => p * k);
    const s = (d.cls === 'person' ? [26, 40] : d.cls === 'smoke' ? [70, 70] : [70, 44]).map((x) => x * (canvas640(ctx)));
    ctx.fillStyle = { smoke: 'rgba(235,235,235,.75)', person: '#2b3036' }[d.cls] ?? ({ blue: '#2f6fc4', red: '#b93a32', white: '#f4f5f5', grey: '#8d959b', black: '#23282c' }[d.colour] ?? '#5b6b75');
    ctx.beginPath();
    if (d.cls === 'person' || d.cls === 'smoke') ctx.arc(u, v, s[0] / 3, 0, 7); else ctx.rect(u - s[0] / 3, v - s[1] / 4, (2 * s[0]) / 3, s[1] / 2);
    ctx.fill();
    outline(ctx, d.label, u - s[0] / 2, v - s[1] / 2, s[0], s[1]);
  }
}
const canvas640 = (ctx) => ctx.canvas.width / 640;

export function outline(ctx, label, x, y, w, h) {
  const s = canvas640(ctx);
  ctx.strokeStyle = '#ffd34d';
  ctx.lineWidth = 2 * s;
  ctx.strokeRect(x, y, w, h);
  ctx.font = `600 ${14 * s}px ${FONT}`;
  const tw = ctx.measureText(label).width + 8 * s;
  const lx = Math.max(0, Math.min(x, ctx.canvas.width - tw)), ly = y > 20 * s ? y - 19 * s : y + h;
  ctx.fillStyle = '#ffd34d';
  ctx.fillRect(lx, ly, tw, 19 * s);
  ctx.fillStyle = '#17252f';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, lx + 4 * s, ly + 10 * s);
}

// The day as the drone experienced it: solid while watching, hatched while docked.
export const DAY = [7 * 3600, 24.5 * 3600];
export function drawTimeline(canvas, { snaps, alerts, cursor }) {
  const dpr = devicePixelRatio || 1;
  canvas.width = canvas.clientWidth * dpr;
  canvas.height = 64 * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const w = canvas.clientWidth;
  const X = (t) => ((t - DAY[0]) / (DAY[1] - DAY[0])) * w;
  ctx.fillStyle = '#dbe3e7';
  ctx.fillRect(0, 22, w, 20);
  ctx.fillStyle = hatchPattern(ctx);
  ctx.fillRect(0, 22, w, 20);
  const now = snaps.at(-1)?.frame.t ?? 0;
  for (const s of SORTIES) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(X(s), 22, Math.max(4, X(s + 600) - X(s)), 20);
    if (now > s) { ctx.fillStyle = '#0b5570'; ctx.fillRect(X(s), 22, Math.max(3, X(Math.min(now, s + 600)) - X(s)), 20); }
  }
  ctx.font = `13px ${FONT}`;
  ctx.fillStyle = '#566773';
  ctx.textBaseline = 'alphabetic';
  for (let h = 8; h <= 24; h += w < 600 ? 4 : 2) { ctx.textAlign = h === 24 ? 'right' : 'center'; ctx.fillText(`${String(h % 24).padStart(2, '0')}:00`, X(h * 3600), 59); }
  for (const a of alerts) {
    ctx.fillStyle = SEV_COLOUR[a.severity];
    ctx.beginPath(); ctx.moveTo(X(a.t), 20); ctx.lineTo(X(a.t) - 6, 8); ctx.lineTo(X(a.t) + 6, 8); ctx.fill();
  }
  if (cursor != null) { ctx.fillStyle = '#17252f'; ctx.fillRect(X(cursor) - 1, 4, 3, 42); }
}
