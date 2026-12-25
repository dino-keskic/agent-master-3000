import test from 'node:test';
import assert from 'node:assert';
import { CONTROLS_POSE, bend, clampLines, clampScroll, renderScale, sheetPose, wrapText } from '../../../shared/vr/placement.js';

const measure = (text: string) => text.length;

test('the first sheet is straight ahead at eye level and the rest stay within reach', () => {
  const front = sheetPose(0);
  assert.deepStrictEqual([front.x, Math.abs(front.y) < 0.1, front.yaw === 0], [0, true, true]);
  for (let i = 0; i < 5; i++) {
    const pose = sheetPose(i);
    assert.ok(Math.hypot(pose.x, pose.z) < 1.8, 'close');
    // Its face points back at the user, wherever it stands.
    assert.ok(Math.abs(Math.sin(pose.yaw) * Math.hypot(pose.x, pose.z) + pose.x) < 1e-9);
  }
  assert.ok(sheetPose(1).x < 0 && sheetPose(2).x > 0);
  assert.ok(CONTROLS_POSE.z > front.z);
});

test('scrolling stops at both ends', () => {
  assert.equal(clampScroll(-5, 100, 40), 0);
  assert.equal(clampScroll(500, 100, 40), 60);
  assert.equal(clampScroll(10, 20, 40), 0);
});

test('text wraps at words, breaks what cannot fit, and never loops', () => {
  assert.deepStrictEqual(wrapText('one two three', 7, measure), ['one two', 'three']);
  assert.deepStrictEqual(wrapText('abcdefghij k', 4, measure), ['abcd', 'efgh', 'ij k']);
  assert.deepStrictEqual(wrapText('', 4, measure), ['']);
  assert.deepStrictEqual(wrapText('ab', 0, measure).join(''), 'ab');
});

test('code keeps its indentation', () => {
  assert.deepStrictEqual(wrapText('    a = 1', 20, measure, true), ['    a = 1']);
});

test('a cut line says it was cut', () => {
  assert.deepStrictEqual(clampLines(['one two', 'three four', 'five'], 2), ['one two', 'three four…']);
  assert.deepStrictEqual(clampLines(['a'], 2), ['a']);
});

test('every part of a bent sheet is as far from the user as its middle', () => {
  for (const x of [-0.85, -0.3, 0, 0.5, 0.85]) {
    const p = bend(x, 1.6);
    assert.ok(Math.abs(Math.hypot(p.x, 1.6 - p.z) - 1.6) < 1e-9);
  }
});

test('the headset draws at its own resolution, within what it can keep up with', () => {
  assert.equal(renderScale(1.3), 1.3);
  assert.equal(renderScale(4), 1.5);
  assert.equal(renderScale(0.7), 1);
  assert.equal(renderScale(undefined), 1.2);
});
