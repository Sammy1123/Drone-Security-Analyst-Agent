// The agent loop: perceive -> locate -> remember -> judge -> recommend -> steer.
import { SITE, clock, zoneAt, zoneById, zoneCentre } from './world.js';
import { pixelToGround, dist } from './geo.js';
import { perceive } from './perceive.js';
import { Memory } from './memory.js';
import { RULES, TELEMETRY_RULES, DEFAULT_PARAMS, cap } from './rules.js';

const RANK = { medium: 1, high: 2, critical: 3 };

export class Agent {
  constructor({ site = SITE, mode = 'coverage', params = {}, disabled = [], store = null } = {}) {
    this.site = site;
    this.params = { ...DEFAULT_PARAMS, ...params };
    this.disabled = new Set(disabled);
    this.memory = new Memory(site, mode);
    this.store = store;
    this.alerts = [];
    this.log = [];
    this.open = new Map(); // rule + entity + visit -> alert
    this.target = null;
  }

  isNight = (t) => {
    const h = (t % 86400) / 3600, { nightStart: a, nightEnd: b } = this.params;
    return a > b ? h >= a || h < b : h >= a && h < b;
  };

  // Fuse a detection with telemetry: pixel -> ground -> zone.
  locate(det, tel) {
    let pos = det.pixel && (tel.project ? tel.project(...det.pixel) : pixelToGround(...det.pixel, tel));
    if (!pos) {
      const c = det.zoneHint ? zoneCentre(zoneById(this.site, det.zoneHint)) : [tel.x, tel.y];
      pos = [c[0] + det.index * 6, c[1]];
    }
    // Pixel noise can push an object at the boundary a metre outside the site.
    pos = [Math.min(this.site.width, Math.max(0, pos[0])), Math.min(this.site.height, Math.max(0, pos[1]))];
    return { ...det, pos, zone: zoneAt(this.site, ...pos).id };
  }

  ingest(frame) {
    const { t, telemetry: tel } = frame;
    const detections = perceive(frame.caption, this.site).map((d) => this.locate(d, tel));
    const views = this.memory.look(t, tel);
    const { matches, departed, merged } = this.memory.observe(t, tel, detections);
    for (const { from, to } of merged) for (const a of this.alerts) if (a.entityId === from) a.entityId = to;

    const events = [];
    for (const m of matches) this.logMatch(m, frame, events);
    for (const e of departed) {
      events.push(this.note(frame, e, 'left', `${cap(e.label)} no longer at ${this.zoneName(e.zone)}: last seen ${this.clock(e.lastSeen)}, spot confirmed empty ${this.clock(t)}.`));
    }
    const alerts = [...this.judge(frame, matches), ...this.judgeTelemetry(frame)];
    const result = { frame, detections, matches, views, departed, merged, events, alerts };
    this.store?.record(result);
    return result;
  }

  clock = (t) => clock(t, this.site.showSeconds);

  zoneName = (id) => zoneById(this.site, id).name;

  note(frame, e, kind, text) {
    const entry = { t: frame.t, frameId: frame.id, entityId: e.id, kind, text };
    this.log.push(entry);
    return entry;
  }

  logMatch({ entity: e, isNew, newVisit, zoneChanged, det }, frame, events) {
    const at = `${this.zoneName(det.zone)}, ${this.clock(frame.t)}`;
    const doing = det.action ? ` (${det.action})` : '';
    if (isNew) events.push(this.note(frame, e, 'spotted', `${cap(e.label)} spotted at ${at}${doing}.`));
    else if (newVisit) events.push(this.note(frame, e, 'returned', `${cap(e.label)} returned, visit ${e.visits.length} today: ${at}${doing}.`));
    else if (zoneChanged) events.push(this.note(frame, e, 'moved', `${cap(e.label)} spotted at ${at}${doing}.`));
  }

  judge(frame, matches) {
    const out = [];
    for (const { entity: e, det } of matches) {
      const zone = zoneById(this.site, det.zone);
      const visit = e.visits[e.visits.length - 1];
      const ctx = { e, det, zone, visit, t: frame.t, night: this.isNight(frame.t), isNight: this.isNight, params: this.params };
      for (const rule of RULES) {
        if (this.disabled.has(rule.id)) continue;
        if (!rule.immediate && !e.confirmed) continue; // a single glimpse may be a false detection
        const hit = rule.test(ctx);
        if (hit) this.raise(frame, rule, hit, `${rule.id}:${e.id}:${e.visits.length}:${rule.id === 'loitering' ? zone.id : ''}`, e, zone, out);
      }
    }
    return out;
  }

  judgeTelemetry(frame) {
    const out = [];
    for (const rule of TELEMETRY_RULES) {
      const hit = !this.disabled.has(rule.id) && rule.test({ tel: frame.telemetry, params: this.params });
      if (hit) this.raise(frame, rule, hit, `${rule.id}:${frame.telemetry.sortie ?? 0}`, null, null, out);
    }
    return out;
  }

  raise(frame, rule, hit, key, e, zone, out) {
    // One situation, one alert: repeats and lesser alerts about the same subject become evidence.
    const severity = hit.severity ?? rule.severity;
    const existing = this.open.get(key)
      ?? (e && this.alerts.find((a) => a.entityId === e.id && RANK[a.severity] > RANK[severity] && frame.t - a.lastT < 600));
    if (existing) {
      existing.lastT = frame.t;
      existing.evidence.push(frame.id);
      return;
    }
    const alert = {
      id: this.alerts.length + 1, rule: rule.id, severity, t: frame.t, lastT: frame.t, frameId: frame.id,
      entityId: e?.id ?? null, zone: zone?.id ?? null, title: hit.title,
      text: `${hit.title}, ${this.clock(frame.t)}.`, reason: hit.reason + this.context(rule, e, frame.t), recommend: hit.recommend, evidence: [frame.id],
    };
    this.open.set(key, alert);
    this.alerts.push(alert);
    out.push(alert);
  }

  // Connect a new alert with earlier ones a human would want in the same breath.
  context(rule, e, t) {
    if (!e || rule.id === 'repeat_visitor') return '';
    const recon = this.alerts.find((a) => a.rule === 'repeat_visitor' && t - a.t < 6 * 3600);
    if (recon && e.cls === 'person' && this.isNight(t)) {
      const van = this.memory.byId(recon.entityId);
      return ` Context: a ${van?.label ?? 'vehicle'} was flagged for possible reconnaissance at ${clock(recon.t)}.`;
    }
    return '';
  }

  // Where should the drone look next? Follow live suspects, otherwise close the
  // blind spot with the highest risk x staleness, discounted by travel time.
  steer = (t, pos) => {
    const suspect = this.alerts
      .filter((a) => a.entityId && RANK[a.severity] >= 2)
      .map((a) => this.memory.byId(a.entityId))
      .find((e) => e?.cls === 'person' && !e.clearedAt && t - e.lastSeen < 180);
    if (suspect) {
      this.target = { pos: suspect.pos, reason: `Keeping ${suspect.label} in view at ${this.zoneName(suspect.zone)}` };
      return this.target.pos;
    }
    if (this.target?.zone && dist(pos, this.target.pos) > 2) return this.target.pos;
    let best = null;
    for (const z of this.site.zones) {
      if (z.id === 'yard') continue;
      const stale = Math.min(t - this.memory.zoneLastSeen(z.id), 900);
      const c = z.id === 'north_fence' ? [pos[0] < 120 ? 190 : 50, 146] : zoneCentre(z);
      const score = z.risk * stale - dist(pos, c) / 9;
      if (!best || score > best.score) best = { score, zone: z.id, pos: c, stale, reason: stale >= 900 ? `${cap(z.name)} not yet checked this sortie` : `${cap(z.name)} unseen for ${Math.round(stale)} s` };
    }
    this.target = best;
    return best.pos;
  };
}
