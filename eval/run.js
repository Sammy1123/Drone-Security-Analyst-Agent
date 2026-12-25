// Ablation study: does coverage-aware memory, and letting the agent steer, help?
// Each condition replays the same simulated days; only the memory or patrol changes.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Agent } from '../src/agent.js';
import { Simulator, groundTruth, DEFAULT_NOISE } from '../src/sim.js';

const SEEDS = 100;
const SEED_BASE = 5000; // held out: development used seeds 1 to 3 and 1000 to 1039
const CONDITIONS = [
  { id: 'frame', name: 'Consecutive frames only', mode: 'frame', steer: false },
  { id: 'timeout', name: 'Re-ID with 60 s timeout', mode: 'timeout', steer: false },
  { id: 'coverage', name: 'Coverage-aware memory', mode: 'coverage', steer: false },
  { id: 'directed', name: 'Coverage-aware + agent-directed patrol', mode: 'coverage', steer: true },
];
const NOISE = [0, 0.08, 0.2, 0.35];

function runOne({ cond, seed, miss }) {
  const agent = new Agent({ mode: cond.mode });
  const sim = new Simulator({ seed: SEED_BASE + seed, policy: cond.steer ? agent.steer : null, noise: { ...DEFAULT_NOISE, miss } });
  for (let f; (f = sim.next());) agent.ingest(f);
  const truth = groundTruth(SEED_BASE + seed);
  const hits = (inc) => agent.alerts.filter((a) => inc.rules.includes(a.rule) && a.t >= inc.from - 10 && a.t <= inc.to + 60);
  const incidents = truth.incidents.map((inc) => {
    const h = hits(inc);
    return { id: inc.id, found: h.length > 0, delay: h.length ? Math.max(0, Math.min(...h.map((a) => a.t)) - inc.from) : null };
  });
  const trueAlerts = new Set(truth.incidents.flatMap(hits));
  const f150 = agent.memory.entities.filter((e) => e.confirmed && e.make === 'Ford F150').reduce((n, e) => n + e.visits.length, 0);
  return { cond: cond.id, miss, incidents, falseAlerts: agent.alerts.filter((a) => !trueAlerts.has(a)).length, f150, f150Ok: f150 === truth.f150Visits };
}

if (!isMainThread) {
  parentPort.postMessage(workerData.map(runOne));
} else {
  const jobs = [];
  for (let seed = 0; seed < SEEDS; seed++) for (const cond of CONDITIONS) jobs.push({ cond, seed, miss: DEFAULT_NOISE.miss });
  for (const miss of NOISE.filter((m) => m !== DEFAULT_NOISE.miss)) for (let seed = 0; seed < SEEDS / 2; seed++) for (const cond of [CONDITIONS[3]]) jobs.push({ cond, seed, miss });
  const n = Math.max(1, Math.min(6, availableParallelism() - 2));
  const parts = Array.from({ length: n }, (_, i) => jobs.filter((_, k) => k % n === i));
  const rows = (await Promise.all(parts.map((p) => new Promise((ok, fail) => new Worker(new URL(import.meta.url), { workerData: p }).once('message', ok).once('error', fail))))).flat();

  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? null;
  const summarise = (rs) => {
    const inc = rs.flatMap((r) => r.incidents);
    return {
      runs: rs.length, recall: mean(inc.map((i) => +i.found)), falseAlertsPerDay: mean(rs.map((r) => r.falseAlerts)),
      medianDelay: median(inc.filter((i) => i.found).map((i) => i.delay)), visitCountCorrect: mean(rs.map((r) => +r.f150Ok)), meanVisitCount: mean(rs.map((r) => r.f150)),
      byIncident: Object.fromEntries([...new Set(inc.map((i) => i.id))].map((id) => [id, mean(inc.filter((i) => i.id === id).map((i) => +i.found))])),
    };
  };
  const out = {
    seeds: SEEDS, noise: DEFAULT_NOISE,
    conditions: CONDITIONS.map((c) => ({ id: c.id, name: c.name, ...summarise(rows.filter((r) => r.cond === c.id && r.miss === DEFAULT_NOISE.miss)) })),
    noiseSweep: NOISE.map((miss) => ({ miss, ...summarise(rows.filter((r) => r.cond === 'directed' && r.miss === miss)) })),
  };
  writeFileSync(new URL('./results.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
  const pct = (x) => `${Math.round(x * 100)}%`;
  console.table(out.conditions.map((c) => ({ condition: c.name, recall: pct(c.recall), falsePerDay: c.falseAlertsPerDay.toFixed(2), medianDelay: c.medianDelay, visitsOk: pct(c.visitCountCorrect), meanVisits: c.meanVisitCount.toFixed(1) })));
  console.table(Object.fromEntries(out.conditions.map((c) => [c.id, Object.fromEntries(Object.entries(c.byIncident).map(([k, v]) => [k, pct(v)]))])));
  console.table(out.noiseSweep.map((c) => ({ miss: c.miss, runs: c.runs, recall: pct(c.recall), falsePerDay: c.falseAlertsPerDay.toFixed(2), visitsOk: pct(c.visitCountCorrect) })));
}
