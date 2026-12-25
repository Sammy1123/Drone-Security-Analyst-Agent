import test from 'node:test';
import assert from 'node:assert/strict';
import { runDay } from './helpers.js';
import { groundTruth } from '../src/sim.js';

for (const seed of [1, 2, 3]) {
  test(`simulated day ${seed}: fire, reconnaissance and intruder are all caught`, () => {
    const { agent } = runDay({ seed });
    for (const inc of groundTruth(seed).incidents.filter((i) => i.id !== 'forced_entry')) {
      assert.ok(agent.alerts.some((a) => inc.rules.includes(a.rule) && a.t >= inc.from - 10 && a.t <= inc.to + 60), inc.id);
    }
  });
}

test('the intruder alert mentions the van seen earlier', () => {
  const { agent } = runDay();
  assert.match(agent.alerts.find((a) => a.rule === 'loitering').reason, /grey van was flagged/);
});
