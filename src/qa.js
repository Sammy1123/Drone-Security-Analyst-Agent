// Question answering over the index. The rule-based planner answers offline and
// instantly; the language model (see llm.js) uses the same tables as tools.
import { clock, zoneById, isNight } from './world.js';
import { perceive, zoneFromText, VEHICLES } from './perceive.js';
import { cap } from './rules.js';

const DAY = 86400;
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Times before dayStart belong to the night at the end of the operating day.
export function parseTimes(q, dayStart = 5 * 3600) {
  const out = [];
  for (const m of q.matchAll(/\b(\d{1,2}):(\d{2})\b|\b(\d{1,2})\s?(am|pm)\b|\b(midnight|noon)\b/g)) {
    let s;
    if (m[1]) s = +m[1] * 3600 + +m[2] * 60;
    else if (m[3]) s = ((+m[3] % 12) + (m[4] === 'pm' ? 12 : 0)) * 3600;
    else s = m[5] === 'noon' ? 12 * 3600 : 0;
    out.push(s < dayStart ? s + DAY : s);
  }
  return out;
}

export function timeRange(q) {
  const ts = parseTimes(q);
  if (ts.length >= 2) return [Math.min(ts[0], ts[1]), Math.max(ts[0], ts[1]) + 59];
  if (ts.length === 1) {
    if (/\b(after|since|from)\b/.test(q)) return [ts[0], Infinity];
    if (/\b(before|until)\b/.test(q)) return [-Infinity, ts[0]];
    const pad = /\b(around|about|near|midnight)\b/.test(q) ? 900 : 300;
    return [ts[0] - pad, ts[0] + pad];
  }
  if (/\bmorning\b/.test(q)) return [5 * 3600, 12 * 3600];
  if (/\bafternoon\b/.test(q)) return [12 * 3600, 18 * 3600];
  if (/\bevening\b/.test(q)) return [18 * 3600, 22 * 3600];
  if (/\b(tonight|night|overnight)\b/.test(q)) return [22 * 3600, 29 * 3600];
  return null;
}

export class Analyst {
  constructor(agent, store) {
    Object.assign(this, { agent, store, focus: null });
  }

  zone = (id) => zoneById(this.agent.site, id)?.name ?? id;

  entities() {
    return this.agent.memory.entities.filter((e) => e.confirmed || e.cls === 'smoke');
  }

  // Which entities is the question about? Falls back to the last subject for "it" and "they".
  subject(q) {
    const all = this.entities();
    const det = perceive(q, this.agent.site)[0];
    if (det) {
      const hit = all.filter((e) => e.cls === det.cls && ['colour', 'make', 'clothing'].every((k) => !det[k] || e[k] === det[k]));
      return { asked: true, hit };
    }
    if (/\bvehicles?\b/.test(q)) return { asked: true, hit: all.filter((e) => VEHICLES.has(e.cls)) };
    if (/\bhoodie|hi-?vis\b/.test(q)) return { asked: true, hit: all.filter((e) => e.clothing?.includes(/hoodie/.test(q) ? 'hoodie' : 'hi-vis')) };
    if (this.focus && /\b(it|its|they|them|he|she|that|this)\b/.test(q)) return { asked: true, hit: this.focus.filter((e) => all.includes(e)) };
    return { asked: false, hit: all };
  }

  ask(question) {
    const q = question.toLowerCase();
    if (!this.store.all('SELECT 1 FROM frames LIMIT 1').length) return { text: 'No frames have been processed yet.', frames: [] };
    const { asked, hit } = this.subject(q);
    const range = timeRange(q);
    const zone = zoneFromText(this.agent.site, q);
    if (asked && hit.length) this.focus = hit;

    if (/summar|overview|recap|what happened(?: today| overall)?\??$/.test(q) && !range) return { text: this.summary(), frames: [] };
    if (/\bwhy\b|\bexplain\b/.test(q)) return this.why(q, hit, asked);
    if (/should (?:i|we)|recommend|next step|what now/.test(q)) return this.recommend();
    if (/blind|not watch|coverage|unseen|gap/.test(q)) return this.blindSpots();
    if (zone && range && /\b(was|were|anyone|anything|anybody|is|empty|there)\b/.test(q)) return this.presence(zone, parseTimes(q)[0] ?? range[0], asked ? hit : null, asked);
    if (/alert|warning|incident|suspicious|threat/.test(q)) return this.alerts(range, hit, asked);
    if (/\b(?:never|without|not|didn't)\b.*\b(?:enter\w*|came|come|coming|going|went)\b/.test(q)) return this.gateOnly();
    if (asked && !hit.length) return { text: 'Nothing matching that was confirmed in the footage so far.', frames: [] };
    if (asked && /how (?:many|often)|enter|came|visit|return|twice|times/.test(q)) return this.visits(hit, range);
    if (asked && /\b(leave|left|gone|go|where)\b/.test(q)) return this.whereabouts(hit);
    if (/what (?:objects|things|vehicles|people|was|were|did)|which|who|objects|how many/.test(q) && !range && !zone) return this.inventory(asked ? hit : this.entities());
    return this.events(range, asked ? hit : null, zone);
  }

  summary() {
    const es = this.entities();
    const vehicles = [...es.filter((e) => VEHICLES.has(e.cls))].map((e) => `a ${e.label}${e.visits.length > 1 ? ` (${e.visits.length} visits)` : ''}`);
    const worst = [...this.agent.alerts].sort((a, b) => ['critical', 'high', 'medium'].indexOf(a.severity) - ['critical', 'high', 'medium'].indexOf(b.severity) || a.t - b.t).slice(0, 4).sort((a, b) => a.t - b.t);
    const [span] = this.store.all('SELECT min(t) a, max(t) b, count(*) n FROM frames');
    const short = span.b - span.a < 300;
    const people = es.filter((e) => e.cls === 'person').length;
    const seen = [...vehicles, ...(people ? [people === 1 ? 'one person' : `${people} tracks of people`] : [])];
    return `Between ${clock(span.a, short)} and ${clock(span.b, short)} the drone analysed ${span.n} frames and saw ${seen.length ? list(seen) : 'no people or vehicles'}`
      + (worst.length ? `, and raised ${plural(this.agent.alerts.length, 'alert')}, most seriously ${list(worst.map((a) => `${a.title.toLowerCase()} at ${clock(a.t)}`))}.` : ', with nothing that needed an alert.');
  }

  inventory(es) {
    if (!es.length) return { text: 'Nothing has been confirmed so far.', frames: [] };
    const lines = es.map((e) => `- ${cap(e.label)}: ${this.zone(e.visits[0].zones[0])} first at ${clock(e.firstSeen)}, ${plural(e.visits.length, 'visit')}, ${plural(e.sightings, 'sighting')}`);
    return { text: `${plural(es.length, 'confirmed object')}:\n${lines.join('\n')}`, frames: this.framesOf(es) };
  }

  visits(es, range) {
    const lines = es.map((e) => {
      const vs = e.visits.filter((v) => !range || (v.end >= range[0] && v.start <= range[1]));
      const unsure = vs.some((v) => v.assumed) ? ' The drone was away for part of this, so a short exit in between cannot be ruled out.' : '';
      return `${cap(e.label)} was here ${vs.length === 1 ? 'once' : vs.length === 2 ? 'twice' : `${vs.length} times`}: ${list(vs.map((v) => `${clock(v.start)} (last seen ${clock(v.end)}, ${list(v.zones.map(this.zone))})`))}.${unsure}`;
    });
    return { text: lines.join('\n'), frames: this.framesOf(es) };
  }

  // Vehicles that stopped at the gate and were never seen further in.
  gateOnly() {
    const es = this.entities().filter((e) => VEHICLES.has(e.cls) && e.visits.every((v) => v.zones.every((z) => z === 'main_gate')));
    return es.length ? this.visits(es) : { text: 'No confirmed vehicle has only been seen at the gate so far.', frames: [] };
  }

  whereabouts(es) {
    const lines = es.map((e) => (e.clearedAt
      ? `${cap(e.label)} was last seen at ${this.zone(e.zone)} at ${clock(e.lastSeen)}. That spot was confirmed empty at ${clock(e.clearedAt)}, so it left some time between the two.`
      : `${cap(e.label)} was last seen at ${this.zone(e.zone)} at ${clock(e.lastSeen)}. The spot has not been found empty since, so it may still be there.`));
    return { text: lines.join('\n'), frames: this.framesOf(es) };
  }

  // The honest version of "was anyone there?": separates empty from unobserved.
  presence(zone, t, es, asked) {
    const { before, after } = this.store.looks(zone.id, t);
    const at = (look) => {
      if (!look) return null;
      const ids = es && es.map((e) => e.id);
      const rows = this.store.all('SELECT DISTINCT label, entity_id FROM detections WHERE zone=? AND t BETWEEN ? AND ?', [zone.id, look.t - 20, look.t + 20])
        .filter((r) => this.agent.memory.byId(r.entity_id)?.confirmed && (!ids || ids.includes(r.entity_id)));
      return { ...look, seen: [...new Set(rows.map((r) => r.label))] };
    };
    const b = at(before), a = at(after);
    const say = (l) => (l.seen.length ? list(l.seen) : asked ? 'no match' : 'empty');
    const frames = [b, a].filter(Boolean).map((l) => l.frame_id);
    if (b && t - b.t <= 60) return { text: `The drone was watching ${zone.name} at ${clock(b.t)} and saw ${b.seen.length ? list(b.seen) : asked ? 'no match' : 'nobody and no vehicles'}.`, frames };
    const parts = [`I can't confirm that. The drone was not looking at ${zone.name} at ${clock(t)}.`];
    if (b) parts.push(`Last look before, at ${clock(b.t)}: ${say(b)}.`);
    if (a) parts.push(`Next look, at ${clock(a.t)}: ${say(a)}.`);
    const both = b && a && b.seen.filter((s) => a.seen.includes(s));
    if (both?.length) parts.push(`${cap(list(both))} probably stayed in between, but nobody was watching.`);
    return { text: parts.join(' '), frames };
  }

  blindSpots() {
    const spans = this.store.all('SELECT sortie, min(t) a, max(t) b FROM frames GROUP BY sortie ORDER BY a');
    const gaps = spans.slice(1).map((s, i) => [spans[i].b, s.a]);
    const night = gaps.filter(([, b]) => isNight(this.agent.site, b)).length;
    return { text: gaps.length ? `While docked the drone saw nothing during ${list(gaps.map(([a, b]) => `${clock(a)} to ${clock(b)}`))}. I treat anything in those periods as unknown, not as clear.${night ? ' The gap before the midnight sortie matters most: consider an extra flight around 22:00.' : ''}` : 'There were no gaps between sorties so far.', frames: [] };
  }

  alerts(range, hit, asked) {
    const as = this.agent.alerts.filter((a) => (!range || (a.t >= range[0] && a.t <= range[1])) && (!asked || hit.some((e) => e.id === a.entityId)));
    if (!as.length) return { text: 'No alerts match that.', frames: [] };
    return { text: `${plural(as.length, 'alert')}:\n${as.map((a) => `- [${a.severity}] ${a.text} ${a.reason}`).join('\n')}`, frames: as.map((a) => a.frameId) };
  }

  why(q, hit, asked) {
    const words = q.match(/[a-z]{4,}/g) ?? [];
    const scored = this.agent.alerts.map((a) => {
      const text = `${a.title} ${a.rule} ${a.reason}`.toLowerCase();
      return { a, s: words.filter((w) => text.includes(w)).length + (asked && hit.some((e) => e.id === a.entityId) ? 1 : 0) };
    }).sort((x, y) => y.s - x.s);
    if (!scored[0]?.s) return { text: 'I have no alert matching that to explain.', frames: [] };
    const { a } = scored[0];
    return { text: `${a.text} ${a.reason} It is backed by ${plural(a.evidence.length, 'frame')}. Recommended: ${a.recommend}`, frames: a.evidence };
  }

  recommend() {
    const seen = new Set();
    const as = [...this.agent.alerts].reverse().filter((a) => !seen.has(a.recommend) && seen.add(a.recommend)).slice(0, 4);
    if (!as.length) return { text: 'Nothing needs action. Continue the normal patrol.', frames: [] };
    return { text: `Most recent first:\n${as.map((a) => `- ${a.title} (${clock(a.t)}): ${a.recommend}`).join('\n')}`, frames: as.map((a) => a.frameId) };
  }

  events(range, es, zone) {
    const rows = this.agent.log.filter((l) => (!range || (l.t >= range[0] && l.t <= range[1]))
      && (!es || es.some((e) => e.id === l.entityId)) && this.agent.memory.byId(l.entityId)?.confirmed
      && (!zone || l.text.toLowerCase().includes(zone.name)));
    if (!rows.length) {
      const watched = range && this.store.all('SELECT count(*) n FROM frames WHERE t BETWEEN ? AND ?', [Math.max(range[0], 0), Math.min(range[1], 1e6)])[0].n;
      return { text: range && !watched ? 'The drone was docked at that time, so I have no footage of it.' : 'Nothing was logged for that.', frames: [] };
    }
    return { text: rows.slice(0, 25).map((r) => `- ${r.text}`).join('\n') + (rows.length > 25 ? `\n...and ${rows.length - 25} more.` : ''), frames: rows.map((r) => r.frameId) };
  }

  framesOf(es) {
    if (!es.length) return [];
    return this.store.all(`SELECT frame_id FROM detections WHERE entity_id IN (${es.map((e) => e.id).join(',')}) ORDER BY t`).map((r) => r.frame_id);
  }
}
