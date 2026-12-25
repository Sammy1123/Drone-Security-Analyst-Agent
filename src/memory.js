// Entity memory. The central idea: a drone is blind almost everywhere almost
// all of the time, so "not detected" only means "not there" when the camera was
// actually pointed at the place. Every entity and every 10 m ground cell keeps
// that distinction.
import { groundToPixel, dist } from './geo.js';
import { zoneAt } from './world.js';
import { VEHICLES, labelOf } from './perceive.js';

const CELL = 10;
const CLEAR_AFTER = 4; // consecutive looks at an empty spot before we believe it (0.08^4 = 0.004% by chance)
const RECLAIM = 90; // s; reappearing in the same spot this soon means the detector blinked, not that it left
const SAME_VISIT = 600; // s; a shorter absence is movement on site, not a new visit
const SPEED = { person: 1.8, smoke: 0.2, animal: 5, bicycle: 7 };

// mode: 'coverage' (this project), or two baselines kept for the ablation:
//   'frame'   - a track lives only while it is detected in consecutive frames
//   'timeout' - appearance re-ID, but a gap over 60 s counts as leaving
export class Memory {
  constructor(site, mode = 'coverage') {
    this.site = site;
    this.mode = mode;
    this.entities = [];
    this.nextId = 1;
    this.cells = [];
    for (let y = CELL / 2; y < site.height; y += CELL) {
      for (let x = CELL / 2; x < site.width; x += CELL) this.cells.push({ x, y, zone: zoneAt(site, x, y)?.id, seen: null });
    }
  }

  byId(id) {
    return this.entities.find((e) => e.id === id);
  }

  // Marks ground cells in view; returns the fraction of each zone covered.
  look(t, tel) {
    const seen = {}, total = {};
    for (const c of this.cells) {
      total[c.zone] = (total[c.zone] ?? 0) + 1;
      if (tel.fullView || groundToPixel(c.x, c.y, tel)) {
        c.seen = t;
        seen[c.zone] = (seen[c.zone] ?? 0) + 1;
      }
    }
    return Object.entries(seen).map(([zone, n]) => ({ zone, fraction: n / total[zone] }));
  }

  zoneLastSeen(zoneId) {
    const seen = this.cells.filter((c) => c.zone === zoneId).map((c) => c.seen ?? -Infinity).sort((a, b) => b - a);
    return seen[Math.floor(seen.length * 0.4)] ?? -Infinity; // time at which 40% of the zone had been seen
  }

  cost(e, det, t) {
    if (e.cls !== det.cls) return Infinity;
    const gap = t - e.lastSeen;
    if (this.mode === 'frame' && gap > 6) return Infinity;
    const vehicle = VEHICLES.has(e.cls);
    const d = dist(e.pos, det.pos);
    const reach = 10 + (this.site.speeds?.[e.cls] ?? SPEED[e.cls] ?? 14) * Math.min(gap, 60);
    const differs = (k) => Boolean(e[k] && det[k] && e[k] !== det[k]);
    const conflict = differs('colour') || differs('make') || differs('clothing');
    if (this.mode !== 'frame' && !e.confirmed && gap > 15 && d > 30) return Infinity; // one glimpse does not anchor an identity
    const exact = !conflict && e.colour === det.colour && e.make === det.make && e.clothing === det.clothing;
    if (conflict) {
      // Probably a misread attribute. Being in the same spot beats a perfect match far away, but it is
      // believable for a moment.
      const plausible = vehicle ? gap <= 120 && (d < 8 || (e.make && e.make === det.make && d <= reach)) : gap <= 10 && d < 5;
      return plausible ? 0.6 + d / 20 : Infinity;
    }
    // A vague sighting ("person") may continue a specific track only briefly.
    if (d <= reach && gap <= (exact ? 600 : 30)) return 0.5 * (d / reach) + Math.min(d / 80, 0.7) + (exact ? 0 : 0.3);
    // Long-gap re-identification needs something distinctive. Clothing is not enough for people.
    if (vehicle && exact && det.colour) return 1.3 + Math.min(gap / 86400, 0.4);
    return Infinity;
  }

  observe(t, tel, detections) {
    const pairs = [];
    detections.forEach((det, i) => this.entities.forEach((e) => {
      const c = this.cost(e, det, t);
      if (c < Infinity) pairs.push({ i, e, c });
    }));
    pairs.sort((a, b) => a.c - b.c);
    const assigned = new Map(), used = new Set();
    for (const { i, e } of pairs) {
      if (assigned.has(i) || used.has(e)) continue;
      assigned.set(i, e);
      used.add(e);
    }

    const matches = detections.map((det, i) => {
      const known = assigned.get(i);
      const entity = known ?? this.create(det, t);
      const change = known ? this.update(entity, det, t) : { isNew: true };
      return { det, entity, ...change };
    });

    // Negative evidence: we looked straight at the last known spot and it was empty.
    const departed = [];
    const present = new Set(matches.map((m) => m.entity));
    for (const e of this.entities) {
      if (present.has(e) || e.clearedAt) continue;
      if (!(tel.fullView || groundToPixel(e.pos[0], e.pos[1], tel, undefined, 60))) continue;
      if (++e.misses >= (e.confirmed ? CLEAR_AFTER : 2)) {
        e.clearedAt = t;
        if (e.confirmed) departed.push(e);
      }
    }
    const merged = [];
    for (const m of matches) {
      const target = this.mergeTarget(m.entity);
      if (target) {
        merged.push({ from: m.entity.id, to: target.id });
        m.entity = this.merge(target, m.entity);
      }
    }
    return { matches, departed, merged };
  }

  create(det, t) {
    const e = {
      id: this.nextId++, cls: det.cls, colour: det.colour, make: det.make, clothing: det.clothing,
      pos: det.pos, zone: det.zone, firstSeen: t, lastSeen: t, sightings: 1, confirmed: false,
      misses: 0, clearedAt: null, exited: false, zoneSince: t, zoneSightings: 1,
      votes: { [labelOf(det)]: { n: 1, colour: det.colour, make: det.make, clothing: det.clothing } },
      visits: [{ start: t, end: t, zones: [det.zone], assumed: false }],
    };
    e.label = labelOf(e);
    this.entities.push(e);
    return e;
  }

  update(e, det, t) {
    const gap = t - e.lastSeen;
    if (e.clearedAt && gap <= RECLAIM && dist(e.pos, det.pos) < 10) e.clearedAt = null;
    const inbound = /\bdriving in|enter/.test(det.action);
    const newVisit = this.mode === 'coverage'
      ? e.exited || (e.clearedAt && gap > SAME_VISIT) || (inbound && gap > 120)
      : gap > 60;
    const visit = e.visits[e.visits.length - 1];
    const zoneChanged = e.zone !== det.zone;
    if (newVisit) {
      e.visits.push({ start: t, end: t, zones: [det.zone], assumed: false });
    } else {
      visit.end = t;
      if (gap > SAME_VISIT) visit.assumed = true; // nobody checked in between: say so
      if (!visit.zones.includes(det.zone)) visit.zones.push(det.zone);
    }
    if (newVisit || zoneChanged || (this.mode === 'timeout' && gap > 60) || e.clearedAt) {
      e.zoneSince = t;
      e.zoneSightings = 0;
    }
    e.zoneSightings++;
    e.sightings++;
    e.confirmed = e.confirmed || gap <= 20 || e.sightings >= 3;
    Object.assign(e, { pos: det.pos, zone: det.zone, lastSeen: t, misses: 0, clearedAt: null, exited: /driving out|leaving|exit/.test(det.action) });
    this.vote(e, labelOf(det), det);
    return { isNew: false, newVisit: Boolean(newVisit), zoneChanged, gap };
  }

  // Attributes are decided by majority over all sightings, so one misread colour does not stick.
  vote(e, key, det, n = 1) {
    const v = (e.votes[key] ??= { n: 0, colour: det.colour, make: det.make, clothing: det.clothing });
    v.n += n;
    const weight = (x) => x.n * (x.clothing || x.colour ? 3 : 1); // a specific reading outweighs a vague one
    const best = Object.values(e.votes).reduce((a, b) => (weight(b) > weight(a) ? b : a));
    Object.assign(e, { colour: best.colour, make: best.make, clothing: best.clothing });
    e.label = labelOf(e);
  }

  // If the vote settles on a vehicle we already know, the "new" one was a misread first glance.
  mergeTarget(e) {
    if (this.mode === 'frame' || e.sightings < 3 || !VEHICLES.has(e.cls) || !e.colour) return null;
    return this.entities.find((o) => o !== e && o.cls === e.cls && o.label === e.label && o.confirmed && o.lastSeen < e.firstSeen);
  }

  merge(into, e) {
    const last = into.visits[into.visits.length - 1];
    const gap = e.firstSeen - into.lastSeen;
    const separate = this.mode === 'coverage' ? into.exited || (into.clearedAt && gap > SAME_VISIT) : gap > 60;
    if (separate) into.visits.push(...e.visits);
    else {
      last.end = e.lastSeen;
      last.zones = [...new Set([...last.zones, ...e.visits.flatMap((v) => v.zones)])];
    }
    for (const [k, v] of Object.entries(e.votes)) this.vote(into, k, v, v.n);
    into.sightings += e.sightings;
    for (const k of ['pos', 'zone', 'lastSeen', 'misses', 'clearedAt', 'exited', 'zoneSince', 'zoneSightings', 'confirmed']) into[k] = e[k];
    this.entities.splice(this.entities.indexOf(e), 1);
    return into;
  }
}
