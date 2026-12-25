import initSqlJs from 'sql.js';
import { Agent } from '../src/agent.js';
import { FrameStore } from '../src/store.js';
import { Analyst } from '../src/qa.js';
import { Simulator } from '../src/sim.js';
import { parseScript } from '../src/script.js';
import { SITE } from '../src/world.js';

const SQL = await initSqlJs();

export function runScript(text, options = {}) {
  const store = new FrameStore(SQL);
  const agent = new Agent({ store, ...options });
  const { frames, errors } = parseScript(text, SITE);
  frames.forEach((f) => agent.ingest(f));
  return { agent, store, errors, analyst: new Analyst(agent, store), rules: agent.alerts.map((a) => a.rule) };
}

export function runDay({ seed = 1, steer = true, noise, ...options } = {}) {
  const store = new FrameStore(SQL);
  const agent = new Agent({ store, ...options });
  const sim = new Simulator({ seed, noise, policy: steer ? agent.steer : null });
  for (let f; (f = sim.next());) agent.ingest(f);
  return { agent, store, analyst: new Analyst(agent, store) };
}
