import { SITE, clock, zoneById } from './src/world.js';
import { Simulator } from './src/sim.js';
import { Agent } from './src/agent.js';
import { FrameStore } from './src/store.js';
import { Analyst } from './src/qa.js';
import { RULES, TELEMETRY_RULES, cap } from './src/rules.js';
import { labelOf } from './src/perceive.js';
import { parseScript } from './src/script.js';
import { askModel, summariseWithModel } from './src/llm.js';
import { drawMap, drawCamera, drawTimeline, DAY } from './draw.js';
import { analyseVideo, SAMPLE } from './video.js';

// The model needs a server key and has no budget in this deployment, so it is off.
// The built-in planner and the browser detector do all the work.
const MODEL_ENABLED = false;

const $ = (id) => document.getElementById(id);
const SQL = await initSqlJs({ locateFile: (f) => `vendor/${f}` });

// Small DOM helper; text always goes through textContent, so captions cannot inject markup.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}

// ---------- patrol ----------
const settings = { params: {}, disabled: new Set() };
let day;

function startDay() {
  const store = new FrameStore(SQL);
  const agent = new Agent({ store, params: settings.params, disabled: settings.disabled });
  day = {
    store, agent, analyst: new Analyst(agent, store), snaps: [], view: null, playing: true, done: false, history: [], modelSummary: null,
    sim: new Simulator({ policy: $('patrol').value === 'agent' ? agent.steer : null }),
  };
  $('log').replaceChildren();
  $('alerts').replaceChildren(el('p', { className: 'empty', textContent: 'No alerts yet.' }));
  $('chat').replaceChildren();
  $('alertCount').textContent = '';
  step();
  render();
}

const RANK = { medium: 1, high: 2, critical: 3 };
function step() {
  const frame = day.sim.next();
  if (!frame) {
    day.done = true;
    day.playing = false;
    return false;
  }
  const { agent } = day;
  const r = agent.ingest(frame);
  const severity = {};
  for (const a of agent.alerts) if (frame.t - a.lastT < 900 && (RANK[a.severity] > (RANK[severity[a.entityId]] ?? 0))) severity[a.entityId] = a.severity;
  day.snaps.push({
    frame, cells: agent.memory.cells, seen: Float64Array.from(agent.memory.cells, (c) => c.seen ?? -Infinity),
    detections: r.detections.map((d) => ({ ...d, label: labelOf(d) })),
    entities: agent.memory.entities.filter((e) => !e.clearedAt && (e.confirmed || e.lastSeen === frame.t) && frame.t - e.lastSeen < 7200)
      .map((e) => ({ cls: e.cls, label: e.label, x: e.pos[0], y: e.pos[1], age: frame.t - e.lastSeen, severity: severity[e.id] })),
  });
  for (const li of document.querySelectorAll('#log .glimpse')) if (agent.memory.byId(+li.dataset.entity)?.confirmed) li.className = '';
  for (const e of r.events) {
    const sure = agent.memory.byId(e.entityId)?.confirmed || e.kind !== 'spotted';
    const li = el('li', { textContent: e.text, className: sure ? '' : 'glimpse' });
    li.dataset.entity = e.entityId;
    $('log').prepend(li);
  }
  if (r.alerts.length) renderAlerts();
  return true;
}

function alertCard(a, show) {
  return el('article', { className: `alert ${a.severity}` },
    el('header', {}, el('span', { textContent: a.text }), el('span', { className: 'sev', textContent: cap(a.severity) })),
    el('p', { textContent: a.reason }),
    el('p', { className: 'do', textContent: a.recommend }),
    show && el('button', { textContent: 'Show frame', onclick: () => show(a.frameId) }));
}

function renderAlerts() {
  const as = [...day.agent.alerts].reverse();
  $('alertCount').textContent = `(${as.length})`;
  $('alerts').replaceChildren(...as.map((a) => alertCard(a, inspect)));
}

function inspect(frameId) {
  day.playing = false;
  day.view = frameId - 1;
  showTab('live');
  render();
  $('map').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function render() {
  const i = day.view ?? day.snaps.length - 1;
  const snap = day.snaps[i];
  const { frame } = snap, tel = frame.telemetry;
  $('clock').textContent = clock(frame.t, true);
  $('telemetry').textContent = `Sortie ${tel.sortie} of 6, x ${tel.x.toFixed(0)} m, y ${tel.y.toFixed(0)} m, altitude ${tel.alt} m, heading ${tel.heading}°, battery ${tel.battery}%`;
  const trail = [];
  for (let k = i; k >= 0 && k > i - 14 && day.snaps[k].frame.telemetry.sortie === tel.sortie; k--) trail.push(day.snaps[k].frame.telemetry);
  drawMap($('map'), { site: SITE, snap, trail });
  drawCamera($('camera'), snap, frame.t > 20 * 3600);
  drawTimeline($('timeline'), { snaps: day.snaps, alerts: day.agent.alerts, cursor: frame.t });
  const tl = $('timeline');
  tl.ariaValueMax = day.snaps.length;
  tl.ariaValueNow = i + 1;
  tl.ariaValueText = `Frame ${i + 1}, ${clock(frame.t, true)}`;
  $('frameNo').textContent = `${frame.id}`;
  $('caption').textContent = cap(frame.caption.replace(/ ?\[.*?\]/g, '')) + '.';
  $('target').textContent = $('patrol').value === 'fixed' ? 'Flying the fixed route.' : day.view == null && !day.done && day.agent.target ? `Next: ${day.agent.target.reason}.` : '';
  $('play').textContent = day.done && day.view == null ? 'Replay' : day.playing ? 'Pause' : 'Play';
  $('finish').disabled = day.done;
  $('summary').textContent = day.modelSummary ?? day.analyst.summary();
}

async function finished() {
  render();
  if (!MODEL_ENABLED) return;
  const current = day;
  const facts = `${day.analyst.summary()}\nAlerts:\n${day.agent.alerts.map((a) => `${a.text} ${a.reason}`).join('\n')}`;
  try {
    const text = await summariseWithModel(facts);
    if (day === current && text) { day.modelSummary = text; render(); }
  } catch { /* the built-in summary stays */ }
}

let last = 0;
function loop(now) {
  if (day.playing && !document.hidden && now - last >= 1000 / +$('speed').value) {
    last = now;
    if (step()) { if (!$('live').hidden) render(); } else finished();
  }
  requestAnimationFrame(loop);
}

$('play').onclick = () => {
  if (day.done && day.view == null) return startDay();
  day.playing = !day.playing && !day.done;
  day.view = null;
  render();
};
$('finish').onclick = () => { day.view = null; while (step()); finished(); };
$('restart').onclick = startDay;
$('patrol').onchange = startDay;
const seekTo = (i) => { day.playing = false; day.view = Math.max(0, Math.min(day.snaps.length - 1, i)); render(); };
$('timeline').onclick = (e) => {
  const t = DAY[0] + (e.offsetX / e.target.clientWidth) * (DAY[1] - DAY[0]);
  let best = 0;
  day.snaps.forEach((s, i) => { if (Math.abs(s.frame.t - t) < Math.abs(day.snaps[best].frame.t - t)) best = i; });
  seekTo(best);
};
$('timeline').onkeydown = (e) => {
  const d = { ArrowLeft: -1, ArrowRight: 1, PageUp: -20, PageDown: 20 }[e.key];
  if (!d) return;
  e.preventDefault();
  seekTo((day.view ?? day.snaps.length - 1) + d);
};
addEventListener('resize', () => !$('live').hidden && render());

// ---------- questions ----------
let modelDown = false;
async function ask(question) {
  const chat = $('chat');
  const answer = el('div', { className: 'a', textContent: 'Looking through the index.' });
  chat.append(el('div', { className: 'q', textContent: question }), answer);
  chat.scrollTop = chat.scrollHeight;
  const { analyst, history } = day;
  const local = analyst.ask(question); // also supplies the evidence frames
  let text = local.text, note = '';
  if (MODEL_ENABLED && $('useModel').checked && !modelDown) {
    try {
      const r = await askModel(question, history, analyst);
      text = r.text;
      note = `Answered by the language model after ${r.trace.length} ${r.trace.length === 1 ? 'query' : 'queries'}.`;
    } catch (e) {
      modelDown = /unavailable|No model key|returned 404/.test(e.message);
      note = 'Answered by the built-in query planner. The language model is not available right now.';
    }
  }
  history.push({ role: 'user', content: question }, { role: 'assistant', content: text });
  answer.replaceChildren(...[text, note && el('small', { textContent: note })].filter(Boolean));
  if (local.frames.length) answer.append(el('button', { textContent: 'Show evidence frame', onclick: () => inspect(local.frames[0]) }));
  chat.scrollTop = chat.scrollHeight;
}
$('askForm').onsubmit = (e) => {
  e.preventDefault();
  const q = $('question').value.trim();
  if (q) { $('question').value = ''; ask(q); }
};
$('chips').append(...['What objects were in the video?', 'How many times did the blue F150 enter today?', 'When did it leave?', 'Was anyone at the garage at 14:00?', 'What should we do now?']
  .map((q) => el('button', { type: 'button', textContent: q, onclick: () => ask(q) })));

// ---------- frame index ----------
const filters = $('filters');
filters.cls.append(...[['', 'Any'], ['truck', 'Truck'], ['van', 'Van'], ['car', 'Car'], ['person', 'Person'], ['smoke', 'Smoke or fire']].map(([value, text]) => el('option', { value, textContent: text })));
filters.zone.append(el('option', { value: '', textContent: 'Anywhere' }), ...SITE.zones.map((z) => el('option', { value: z.id, textContent: cap(z.name) })));
const inputTime = (v) => { if (!v) return null; const [h, m] = v.split(':').map(Number); const s = h * 3600 + m * 60; return s < 5 * 3600 ? s + 86400 : s; };
function search() {
  const to = inputTime(filters.to.value);
  const rows = day.store.frames({ cls: filters.cls.value, zone: filters.zone.value, from: inputTime(filters.from.value), to: to == null ? null : to + 59, text: filters.text.value });
  const places = {};
  for (const d of day.store.all('SELECT DISTINCT frame_id, zone FROM detections')) (places[d.frame_id] ??= []).push(zoneById(SITE, d.zone).name);
  $('resultCount').textContent = `${rows.length} of ${day.snaps.length} frames match${rows.length > 200 ? '. Showing the first 200.' : '.'}`;
  $('results-body').replaceChildren(...rows.slice(0, 200).map((r) => el('tr', {},
    el('td', {}, el('button', { textContent: `Open ${r.id}`, onclick: () => inspect(r.id) })),
    el('td', { textContent: clock(r.t, true) }), el('td', { textContent: r.caption.replace(/ ?\[.*?\]/g, '') }),
    el('td', { textContent: (places[r.id] ?? []).join(', ') }), el('td', { textContent: `${r.x.toFixed(0)}, ${r.y.toFixed(0)} m at ${r.alt} m` }))));
}
filters.oninput = search;
filters.onsubmit = (e) => e.preventDefault();
filters.onreset = () => setTimeout(search);
$('download').onclick = () => {
  const a = el('a', { href: URL.createObjectURL(new Blob([day.store.db.export()])), download: 'drone-frame-index.sqlite' });
  a.click();
  day.store.cache = {}; // export() closes prepared statements
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

// ---------- test bench ----------
const PRESETS = {
  'Midnight loiterer': `# The drone looks away twice. The agent still joins the dots.
23:58 main gate: person in dark hoodie standing
23:58:10 main gate: person in dark hoodie standing
23:59 garage: no people in view
00:00 parking lot: red Toyota sedan parked
00:01 main gate: person in dark hoodie standing
00:02 main gate: person in dark hoodie climbing the gate`,
  'Fuel store fire': `15:00 fuel store: worker in hi-vis vest walking
15:01 fuel store: thick smoke rising
15:01:05 fuel store: flames near a white van
15:02 fuel store: worker lying motionless`,
  'Truck visits twice': `08:00 main gate: blue Ford F150 driving in
08:01 garage: blue Ford F150 parked
10:00 garage: no vehicles in view
10:00:05 garage: no vehicles in view
10:00:10 garage: no vehicles in view
10:00:15 garage: no vehicles in view
12:00 garage: blue Ford F150 parked`,
  'Break-in with tools': `02:10 north fence: two men with bolt cutters
02:10:05 north fence: two men cutting the fence
02:12 loading dock, battery 18%: person in black jacket running`,
  'Quiet day': `09:00 main gate: white delivery van driving in
09:02 loading dock: white delivery van parked
09:03 loading dock: worker in hi-vis vest walking
09:10 main gate: white delivery van driving out through the gate`,
};
$('presets').append(...Object.entries(PRESETS).map(([name, text]) => el('button', { type: 'button', textContent: name, onclick: () => { $('script').value = text; runBench(); } })));

function report(target, agent, analyst) {
  target.replaceChildren(
    el('p', { textContent: analyst.summary() }),
    ...(agent.alerts.length ? agent.alerts.map((a) => alertCard(a)) : [el('p', { className: 'empty', textContent: 'No alerts.' })]),
    el('ol', { className: 'log' }, ...agent.log.map((l) => el('li', { textContent: l.text }))));
}
function runBench() {
  const { frames, errors } = parseScript($('script').value, SITE);
  $('benchErrors').textContent = errors.join('\n');
  const store = new FrameStore(SQL);
  const agent = new Agent({ store, params: settings.params, disabled: settings.disabled });
  if (!frames.length) return $('benchOut').replaceChildren(el('p', { className: 'empty', textContent: 'Nothing to run. Write at least one line such as "23:58 main gate: person standing".' }));
  frames.forEach((f) => agent.ingest(f));
  report($('benchOut'), agent, new Analyst(agent, store));
}
$('runScript').onclick = runBench;
$('script').value = PRESETS['Midnight loiterer'];
$('rules').append(...[...RULES, ...TELEMETRY_RULES].map((r) => {
  const box = el('input', { type: 'checkbox', checked: true, onchange: () => { settings.disabled[box.checked ? 'delete' : 'add'](r.id); runBench(); } });
  return el('label', { className: 'rule' }, box, el('span', {}, r.name, el('small', { textContent: `${cap(r.severity)}. ${r.describe}` })));
}));
for (const [id, key] of [['p-loiter', 'loiterSeconds'], ['p-ns', 'nightStart'], ['p-ne', 'nightEnd']]) {
  $(id).onchange = (e) => { if (e.target.checkValidity() && e.target.value !== '') { settings.params[key] = +e.target.value; runBench(); } };
}

// ---------- real video ----------
let stop = false;
async function runVideo(getBlob) {
  const status = (t) => { $('videoStatus').textContent = t; };
  const buttons = [$('sampleVideo'), $('videoFile'), $('engine')];
  buttons.forEach((b) => { b.disabled = true; });
  $('stopVideo').hidden = false;
  stop = false;
  $('strip').replaceChildren();
  const thumb = el('canvas', { width: 320, height: 180 });
  try {
    const blob = await getBlob(status);
    const { agent } = await analyseVideo({
      blob, canvas: $('videoCanvas'), engine: $('engine').value, SQL, status, stopped: () => stop,
      onFrame: ({ agent: a, analyst, result, canvas }) => {
        report($('videoOut'), a, analyst);
        if (!result.detections.length) return;
        thumb.getContext('2d').drawImage(canvas, 0, 0, thumb.width, thumb.height);
        const text = cap(result.frame.caption.replace(/ in view/g, '').replace(/ ?\[.*?\]/g, ''));
        $('strip').append(el('figure', {}, el('img', { src: thumb.toDataURL('image/jpeg', 0.7), alt: text }), el('figcaption', { textContent: `${clock(result.frame.t, true)} ${text}` })));
      },
    });
    status(`${stop ? 'Stopped' : 'Done'}. ${agent.memory.entities.filter((e) => e.confirmed).length} objects tracked. The clip's clock starts at 12:00.`);
  } catch (e) {
    status(`Could not analyse this video: ${e.message}`);
  }
  buttons.forEach((b) => { b.disabled = false; });
  $('stopVideo').hidden = true;
}
$('stopVideo').onclick = () => { stop = true; };
$('sampleVideo').onclick = () => runVideo(async (status) => {
  status('Downloading the sample clip.');
  const r = await fetch(SAMPLE);
  if (!r.ok) throw new Error('the sample clip could not be downloaded.');
  return new Blob([await r.arrayBuffer()], { type: 'video/mp4' });
});
$('videoFile').onchange = (e) => { const f = e.target.files[0]; if (f) runVideo(async () => f); e.target.value = ''; };

// ---------- results ----------
async function showResults() {
  const res = await (await fetch('results.json')).json();
  const pct = (x) => `${Math.round(x * 100)}%`;
  $('resultsIntro').textContent = `I replayed ${res.seeds} simulated days with shifted timings and noisy detections, none of them used while building the agent. Every version saw the same days. Only the memory or the patrol changed. The simulator is my own, so this compares versions of the agent. It does not predict accuracy on a real site.`;
  const best = res.conditions.length - 1;
  const measure = (title, key, fmt, max) => el('div', { className: 'measure' }, el('h2', { textContent: title }), ...res.conditions.map((c, i) => {
    const fill = el('span', { className: 'fill' });
    fill.style.width = `${(c[key] / max) * 82}%`;
    return el('div', { className: `bar${i === best ? ' best' : ''}`, title: `${c.name}: ${fmt(c[key])}` }, el('span', { textContent: c.name }), el('span', { className: 'track' }, fill, el('span', { textContent: fmt(c[key]) })));
  }));
  $('chart').replaceChildren(
    measure('Incidents caught', 'recall', pct, 1),
    measure('False alerts per day', 'falseAlertsPerDay', (x) => x.toFixed(2), Math.max(...res.conditions.map((c) => c.falseAlertsPerDay))),
    measure('Average visits counted for the F150 (the truth is 2)', 'meanVisitCount', (x) => x.toFixed(1), Math.max(...res.conditions.map((c) => c.meanVisitCount))),
    measure('Median delay before an alert', 'medianDelay', (x) => `${x} s`, Math.max(...res.conditions.map((c) => c.medianDelay))));
  const NAMES = { fire: 'Fire', recon: 'Reconnaissance van', night_presence: 'Person at night', loitering: 'Loitering', forced_entry: 'Forced entry', restricted_night: 'Restricted zone' };
  const table = (title, head, rows) => el('table', {}, el('caption', { textContent: title }), el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { textContent: h })))), el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', { textContent: c }))))));
  $('incidentTable').replaceChildren(table('Caught, by type of incident', ['Version', ...Object.values(NAMES)], res.conditions.map((c) => [c.name, ...Object.keys(NAMES).map((k) => pct(c.byIncident[k]))])));
  $('noiseTable').replaceChildren(table('Full version, as the vision model gets worse', ['Objects missed per frame', 'Days', 'Incidents caught', 'False alerts per day', 'Visit count right'], res.noiseSweep.map((n) => [pct(n.miss), n.runs, pct(n.recall), n.falseAlertsPerDay.toFixed(2), pct(n.visitCountCorrect)])));
}

// ---------- tabs ----------
const tabs = [...document.querySelectorAll('[data-tab]')];
function showTab(name) {
  for (const b of tabs) {
    const on = b.dataset.tab === name;
    b.ariaSelected = String(on);
    b.tabIndex = on ? 0 : -1;
    $(b.dataset.tab).hidden = !on;
  }
  if (name === 'live') render();
  if (name === 'search') search();
  if (name === 'bench' && !$('benchOut').childElementCount) runBench();
  if (name === 'results') showResults();
}
tabs.forEach((b, i) => {
  b.onclick = () => showTab(b.dataset.tab);
  b.onkeydown = (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; n.focus(); n.click(); }
  };
});

for (const part of document.querySelectorAll('[data-model]')) part.hidden = part.disabled = !MODEL_ENABLED;
startDay();
for (const part of document.querySelectorAll('[inert]')) part.inert = false; // controls work only once their handlers exist
requestAnimationFrame(loop);
