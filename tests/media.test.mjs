import test from 'node:test';
import assert from 'node:assert/strict';
import { pack2d, lm2dAt } from '../src/media.js';

test('tracked joints come back at the right moment of the video', () => {
  const frame = (t, x) => ({ t, image: Array.from({ length: 33 }, (_, j) => ({ x: x + j * 0.001, y: 0.5 })), vis: Array(33).fill(0.9) });
  const lm = pack2d([frame(8.3, 0.2), null, frame(8.3833, 0.3), frame(8.4667, 0.4)]);
  assert.equal(lm.t.length, 3);
  assert.ok(Math.abs(lm2dAt(lm, 8.39)[0].x - 0.3) < 1e-4);
  assert.equal(lm2dAt(lm, 20), null, 'nothing outside the tracked part');
});
