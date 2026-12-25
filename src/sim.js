// Simulator: actors with ground-truth paths, a drone that flies sorties, and a
// stand-in for a vision model that turns what is in view into a caption.
// The agent only ever receives { telemetry, caption }. Ground truth is kept
// apart and used solely by the evaluation.
import { SITE, hms, zoneCentre, zoneById } from './world.js';
import { groundToPixel, dist } from './geo.js';

export const FRAME_DT = 5; // seconds between analysed frames
const SPEED = 9; // m/s
const ALT = 38; // m
const SORTIE_LEN = 600; // s

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SORTIES = [hms(7, 30), hms(10, 0), hms(11, 58), hms(16, 0), hms(20, 30), hms(23, 55)];

// path: [t, x, y, action]; positions are interpolated, action holds until the next point.
// An actor exists only between the first and last point of a segment.
export function buildActors(seed = 1) {
  const r = rng(seed * 7919);
  const j = (s) => Math.round((r() * 2 - 1) * s); // jitter so evaluation runs differ
  const a = j(40), b = j(40), c = j(40), d = j(40), e = j(30);
  const t0 = hms(7, 31, 30) + a, t1 = hms(11, 58, 50) + b;
  const f = hms(16, 3) + c, n = hms(23, 56, 30) + d, v = hms(20, 31) + e;
  return [
    { id: 'f150', noun: 'blue Ford F150 pickup truck', cls: 'truck', segments: [
      [[t0, 120, 1, 'driving in through the gate'], [t0 + 25, 118, 40, 'driving'], [t0 + 50, 48, 78, 'parked'], [hms(9, 12), 48, 78, 'driving'], [hms(9, 13), 120, 1, 'driving']],
      [[t1, 120, 1, 'driving in through the gate'], [t1 + 25, 118, 40, 'driving'], [t1 + 50, 48, 78, 'parked'], [hms(17, 40), 48, 78, 'driving'], [hms(17, 41), 120, 1, 'driving']],
    ] },
    { id: 'worker', noun: 'person in a hi-vis vest', cls: 'person', segments: [
      [[hms(7, 0), 190, 108, 'walking'], [hms(7, 36), 175, 112, 'walking'], [hms(7, 42), 200, 118, 'walking'], [hms(9, 55), 190, 110, 'walking'], [hms(10, 5), 172, 104, 'walking'], [hms(10, 12), 205, 122, 'walking'], [hms(12, 10), 190, 110, 'walking']],
      [[hms(15, 50), 180, 112, 'walking'], [hms(16, 5), 200, 105, 'walking'], [hms(16, 12), 185, 120, 'walking'], [hms(17, 30), 190, 110, 'walking']],
    ] },
    { id: 'delivery', noun: 'white delivery van', cls: 'van', segments: [
      [[hms(9, 50), 206, 112, 'parked'], [hms(10, 7), 206, 112, 'parked'], [hms(10, 8), 120, 1, 'driving out through the gate']],
    ] },
    { id: 'sedan', noun: 'red Toyota sedan', cls: 'car', segments: [
      [[hms(8, 40), 190, 52, 'parked'], [hms(17, 50), 190, 52, 'parked']],
    ] },
    { id: 'recon', noun: 'grey van', cls: 'van', segments: [
      [[hms(10, 1), 138, 5, 'stopped outside the gate'], [hms(10, 6), 138, 5, 'stopped outside the gate']],
      [[hms(16, 1), 138, 5, 'stopped outside the gate'], [hms(16, 5), 138, 5, 'stopped outside the gate']],
      [[v, 138, 5, 'stopped outside the gate'], [v + 330, 138, 5, 'stopped outside the gate']],
    ] },
    { id: 'smoke', noun: 'smoke', cls: 'smoke', segments: [
      [[f, 104, 126, 'rising'], [f + 420, 104, 126, 'rising']],
    ] },
    { id: 'intruder', noun: 'person in a dark hoodie', cls: 'person', segments: [
      [[n, 108, 6, 'standing'], [n + 100, 113, 9, 'standing'], [n + 230, 107, 8, 'standing'], [n + 260, 104, 26, 'climbing over the gate'], [n + 275, 104, 34, 'walking'], [n + 340, 104, 118, 'crouching'], [n + 520, 108, 124, 'crouching']],
    ] },
  ];
}

// What should have been raised, and from when it is knowable.
export function groundTruth(seed = 1) {
  const act = Object.fromEntries(buildActors(seed).map((x) => [x.id, x]));
  const n = act.intruder.segments[0][0][0], f = act.smoke.segments[0][0][0];
  return {
    incidents: [
      { id: 'fire', rules: ['fire_smoke'], from: f, to: f + 420 },
      { id: 'recon', rules: ['repeat_visitor'], from: act.recon.segments[2][0][0], to: act.recon.segments[2][1][0] },
      { id: 'night_presence', rules: ['after_hours_person', 'loitering'], from: n, to: n + 520 },
      { id: 'loitering', rules: ['loitering'], from: n + 120, to: n + 520 },
      { id: 'forced_entry', rules: ['intrusion'], from: n + 260, to: n + 275 },
      { id: 'restricted_night', rules: ['restricted_zone'], from: n + 325, to: n + 520 },
    ],
    f150Visits: 2,
  };
}

export function actorAt(actor, t) {
  for (const seg of actor.segments) {
    if (t < seg[0][0] || t > seg[seg.length - 1][0]) continue;
    let i = 0;
    while (i < seg.length - 2 && t >= seg[i + 1][0]) i++;
    const [ta, xa, ya, action] = seg[i], [tb, xb, yb] = seg[i + 1];
    const k = Math.min(1, (t - ta) / (tb - ta || 1));
    return { x: xa + (xb - xa) * k, y: ya + (yb - ya) * k, action: t >= tb ? seg[i + 1][3] : action };
  }
  return null;
}

const COLOURS = ['blue', 'white', 'red', 'grey', 'black'];
export const DEFAULT_NOISE = { miss: 0.08, colour: 0.03, phantom: 0.01, pixel: 6 };

// Simulated vision model: caption text plus the pixel each object was seen at.
function describe(actors, t, tel, noise, r) {
  const parts = [];
  for (const actor of actors) {
    const p = actorAt(actor, t);
    const px = p && groundToPixel(p.x, p.y, tel);
    if (!px || r() < noise.miss) continue;
    let noun = actor.noun;
    if (r() < noise.colour) noun = noun.replace(/\b(blue|white|red|grey)\b/, COLOURS[Math.floor(r() * COLOURS.length)]);
    const u = Math.round(px[0] + (r() * 2 - 1) * noise.pixel), v = Math.round(px[1] + (r() * 2 - 1) * noise.pixel);
    parts.push(`${noun} ${p.action} [${u},${v}]`);
  }
  if (r() < noise.phantom) parts.push(`person standing [${Math.round(r() * 1280)},${Math.round(r() * 720)}]`);
  return parts.length ? parts.join('; ') : 'no people or vehicles in view';
}

const ROUTE = ['main_gate', 'parking', 'loading_dock', 'fuel_store', 'garage'];

// Yields frames one at a time. `policy(frame)` may return a [x, y] target, which
// is how the agent steers the drone; without it the drone flies a fixed loop.
export class Simulator {
  constructor({ seed = 1, noise = DEFAULT_NOISE, policy = null, site = SITE } = {}) {
    Object.assign(this, { noise, policy, site, actors: buildActors(seed), r: rng(seed) });
    this.sortie = 0;
    this.frameId = 0;
    this.startSortie();
  }

  startSortie() {
    this.t = SORTIES[this.sortie];
    this.pos = [...this.site.dock];
    this.heading = 0;
    this.leg = 0;
    this.hover = 0;
    this.battery = 98;
  }

  next() {
    if (this.frameId) this.advance(); // moves only after the agent has consumed the last frame
    if (this.sortie >= SORTIES.length) return null;
    const telemetry = {
      x: +this.pos[0].toFixed(1), y: +this.pos[1].toFixed(1), alt: ALT, heading: Math.round(this.heading),
      gimbalPitch: -75, battery: Math.round(this.battery), sortie: this.sortie + 1,
    };
    const frame = { id: ++this.frameId, t: this.t, telemetry, caption: describe(this.actors, this.t, telemetry, this.noise, this.r) };
    return frame;
  }

  advance() {
    const elapsed = this.t - SORTIES[this.sortie];
    const returning = elapsed > SORTIE_LEN - 25;
    const directed = !returning && this.policy?.(this.t, this.pos);
    const target = returning ? this.site.dock : directed || zoneCentre(zoneById(this.site, ROUTE[this.leg % ROUTE.length]));
    const d = dist(this.pos, target);
    const step = SPEED * FRAME_DT;
    if (d > 1) {
      const k = Math.min(1, step / d);
      if (d > 6) this.heading = ((Math.atan2(target[0] - this.pos[0], target[1] - this.pos[1]) * 180) / Math.PI + 360) % 360;
      this.pos = [this.pos[0] + (target[0] - this.pos[0]) * k, this.pos[1] + (target[1] - this.pos[1]) * k];
    } else if (++this.hover >= 2) {
      this.hover = 0;
      this.leg++;
    }
    this.battery -= 0.55;
    this.t += FRAME_DT;
    if (this.t > SORTIES[this.sortie] + SORTIE_LEN) {
      this.sortie++;
      if (this.sortie < SORTIES.length) this.startSortie();
    }
  }
}
