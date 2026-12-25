import test from 'node:test';
import assert from 'node:assert/strict';
import { perceive, labelOf } from '../src/perceive.js';
import { pixelToGround, groundToPixel } from '../src/geo.js';
import { SITE } from '../src/world.js';

const labels = (s) => perceive(s, SITE).map(labelOf);

test('reads make, colour and class from a caption', () => {
  assert.deepEqual(labels('blue Ford F150 pickup truck parked [600,300]'), ['blue Ford F150']);
  assert.deepEqual(perceive('blue Ford F150 pickup truck parked [600,300]', SITE)[0].pixel, [600, 300]);
});

test('splits several objects and does not swap their attributes', () => {
  assert.deepEqual(labels('person in a dark hoodie near a blue truck and two dogs'), ['person in dark hoodie', 'blue truck', 'animal', 'animal']);
  assert.deepEqual(labels('man with a ladder and a bag'), ['person']);
});

test('ignores negated objects', () => {
  assert.deepEqual(labels('no people or vehicles in view'), []);
  assert.deepEqual(labels('nobody at the gate'), []);
});

test('a fire truck is a truck, not a fire', () => {
  assert.deepEqual(perceive('red fire truck arriving', SITE).map((d) => d.cls), ['truck']);
});

test('pixel and ground projection are inverse for any drone pose', () => {
  for (const heading of [0, 45, 133, 270]) {
    for (const gimbalPitch of [-90, -75, -50]) {
      const tel = { x: 100, y: 60, alt: 38, heading, gimbalPitch };
      const back = groundToPixel(...pixelToGround(300, 500, tel), tel);
      assert.ok(Math.hypot(back[0] - 300, back[1] - 500) < 1e-6);
    }
  }
});

test('altitude changes where the same pixel lands', () => {
  const tel = { x: 0, y: 0, heading: 0, gimbalPitch: -90 };
  assert.ok(Math.abs(pixelToGround(1000, 360, { ...tel, alt: 80 })[0] - 2 * pixelToGround(1000, 360, { ...tel, alt: 40 })[0]) < 1e-9);
});
