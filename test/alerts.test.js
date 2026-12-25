import test from 'node:test';
import assert from 'node:assert/strict';
import { runScript } from './helpers.js';

const lines = (zone, what, times) => times.map((t) => `${t} ${zone}: ${what}`).join('\n');

test('truck is logged correctly', () => {
  const { agent } = runScript('12:00 garage: blue Ford F150 parked');
  assert.match(agent.log[0].text, /^Blue Ford F150 spotted at garage, 12:00/);
});

test('loitering alert is raised at midnight', () => {
  const { agent } = runScript(lines('main gate', 'person in dark hoodie standing', ['23:59:00', '23:59:15', '00:00', '00:00:30', '00:01']));
  const a = agent.alerts.find((x) => x.rule === 'loitering');
  assert.equal(a.text, 'Person loitering at main gate, 00:01.');
  assert.equal(a.severity, 'high');
});

test('loitering survives the drone looking elsewhere', () => {
  const { rules } = runScript(`23:57 main gate: person in dark hoodie standing
23:57:10 main gate: person in dark hoodie standing
23:58 garage: no people in view
23:59 garage: no people in view
23:59:30 main gate: person in dark hoodie standing`);
  assert.ok(rules.includes('loitering'));
});

test('loitering clock restarts when the spot was seen empty', () => {
  const { rules } = runScript(`14:00 main gate: person in red jacket standing
14:00:10 main gate: person in red jacket standing
14:00:30 main gate: no people in view
14:00:35 main gate: no people in view
14:00:40 main gate: no people in view
14:00:45 main gate: no people in view
14:02:30 main gate: person in red jacket standing`);
  assert.ok(!rules.includes('loitering'));
});

test('a detector blink does not reset the loitering clock', () => {
  const gone = ['23:57:15', '23:57:20', '23:57:25', '23:57:30'].map((t) => `${t} main gate: no people in view`).join('\n');
  const { rules } = runScript(`${lines('main gate', 'person in dark hoodie standing', ['23:57', '23:57:10'])}\n${gone}\n${lines('main gate', 'person in dark hoodie standing', ['23:57:40', '23:59:10'])}`);
  assert.ok(rules.includes('loitering'));
});

test('a brief daytime visit and hi-vis staff raise nothing', () => {
  assert.deepEqual(runScript(lines('main gate', 'person in red jacket walking', ['14:00', '14:00:10', '14:00:20'])).rules, []);
  assert.deepEqual(runScript(lines('fuel store', 'worker in hi-vis vest walking', ['14:00', '14:00:10', '14:05'])).rules, []);
});

test('a single glimpse at night is not enough, a second one is', () => {
  assert.deepEqual(runScript('01:00 garage: person standing').rules, []);
  assert.deepEqual(runScript(lines('garage', 'person standing', ['01:00', '01:00:05'])).rules, ['after_hours_person']);
});

test('emergencies alert on the first frame', () => {
  assert.deepEqual(runScript('15:00 fuel store: thick smoke rising').rules, ['fire_smoke']);
  assert.deepEqual(runScript('15:00 loading dock: worker lying motionless').rules, ['person_down']);
  assert.deepEqual(runScript('02:00 north fence: man with bolt cutters').rules, ['armed']);
  assert.deepEqual(runScript('02:00 north fence: person climbing the fence').rules, ['intrusion']);
});

test('repeat visits to the gate become a reconnaissance alert', () => {
  const stop = (h) => `${h}:00 main gate: grey van stopped\n${h}:00:10 main gate: grey van stopped\n${h}:01 main gate: empty road\n${h}:01:05 main gate: empty road\n${h}:01:10 main gate: empty road\n${h}:01:15 main gate: empty road`;
  const { agent } = runScript(['10', '15', '20'].map(stop).join('\n'));
  assert.deepEqual(agent.alerts.map((a) => a.rule), ['repeat_visitor']);
  assert.match(agent.alerts[0].reason, /3 times today \(10:00, 15:00, 20:00\)/);
});

test('telemetry alone can raise safety alerts', () => {
  assert.deepEqual(runScript('12:00 garage, battery 15%: nothing in view').rules, ['low_battery']);
  assert.deepEqual(runScript('12:00 garage, altitude 140: nothing in view').rules, ['altitude']);
});

test('one situation raises one alert, not one per frame', () => {
  assert.equal(runScript(lines('fuel store', 'smoke rising', ['15:00', '15:00:05', '15:00:10', '15:01'])).rules.length, 1);
});

test('rules can be disabled and thresholds changed', () => {
  const s = lines('main gate', 'person in red jacket standing', ['14:00', '14:00:10', '14:00:40']);
  assert.deepEqual(runScript(s, { params: { loiterSeconds: 30 } }).rules, ['loitering']);
  assert.deepEqual(runScript(s, { params: { loiterSeconds: 30 }, disabled: ['loitering'] }).rules, []);
});
