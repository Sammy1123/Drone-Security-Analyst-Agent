import test from 'node:test';
import assert from 'node:assert/strict';
import { runDay, runScript } from './helpers.js';
import { hms } from '../src/world.js';

const day = runDay();
const ask = (q) => day.analyst.ask(q).text;

test('every frame is indexed once, in time order', () => {
  const rows = day.store.frames();
  assert.equal(rows.length, 726);
  assert.ok(rows.every((r, i) => !i || r.t >= rows[i - 1].t));
});

test('frames can be queried by object, time, zone and text', () => {
  const trucks = day.store.frames({ cls: 'truck' });
  assert.ok(trucks.length > 20 && trucks.every((f) => /F150/.test(f.caption)));
  const late = day.store.frames({ from: hms(23, 55), cls: 'person', zone: 'main_gate' });
  assert.ok(late.length && late.every((f) => f.t >= hms(23, 55)));
  assert.ok(day.store.frames({ text: 'smoke' }).every((f) => /smoke/.test(f.caption)));
});

test('F150 is counted as two visits across the day', () => {
  assert.equal(day.agent.memory.entities.find((e) => e.confirmed && e.label === 'blue Ford F150').visits.length, 2);
  assert.match(ask('How many times did the blue F150 enter today?'), /twice: 07:3\d.*11:5\d/);
});

test('a single colour misread does not create a second vehicle', () => {
  const { agent } = runScript(`12:00 garage: blue Ford F150 parked
12:00:05 garage: white Ford F150 parked
12:00:10 garage: blue Ford F150 parked`);
  assert.deepEqual(agent.memory.entities.map((e) => e.label), ['blue Ford F150']);
});

test('follow-up questions keep the subject', () => {
  ask('How many times did the blue F150 enter today?');
  assert.match(ask('When did it leave?'), /^Blue Ford F150 was last seen at garage/);
});

test('finds vehicles that stopped at the gate and never came in', () => {
  assert.match(ask('Which vehicles stopped at the gate but never came in?'), /^Grey van was here 3 times/);
});

test('unobserved is reported as unknown, observed empty as empty', () => {
  assert.match(ask('Was anyone at the garage at 14:00?'), /^I can't confirm that/);
  assert.match(ask('Was anyone at the main gate at midnight?'), /person in dark hoodie/);
  assert.match(ask('What happened between 13:00 and 15:00?'), /docked/);
  assert.match(ask('Did a green bus come?'), /Nothing matching/);
});

test('model-written SQL is limited to one read-only statement', () => {
  assert.equal(day.store.select('SELECT count(*) n FROM frames;')[0].n, 726);
  for (const bad of ['DROP TABLE frames', 'SELECT 1; DELETE FROM frames', 'WITH x AS (SELECT 1) DELETE FROM frames']) {
    assert.throws(() => day.store.select(bad));
  }
});

test('asking before any frame is safe', () => {
  assert.match(runScript('').analyst.ask('summary').text, /No frames/);
});

test('bad script lines are reported, good ones still run', () => {
  const { errors, agent } = runScript('hello\n12:00 garage: red car parked\n11:00 garage: red car parked');
  assert.equal(errors.length, 2);
  assert.equal(agent.log.length, 1);
});
