import test from 'node:test';
import assert from 'node:assert/strict';
import { Euler, Quaternion, Vector3 } from 'three';
import { projectOrientation, VIEW_AXES } from '../src/orientation-gizmo.js';

const viewRotation = direction => new Quaternion().setFromUnitVectors(
  new Vector3(0, 0, 1), new Vector3(...direction).normalize()
);
const byView = (result, view) => result.buttons.find(button => button.view === view);

test('gizmo directions are defined in world RAS coordinates', () => {
  assert.deepEqual(VIEW_AXES, {
    front: [0, 1, 0], back: [0, -1, 0],
    left: [-1, 0, 0], right: [1, 0, 0],
    top: [0, 0, 1], bottom: [0, 0, -1]
  });
});

test('each standard camera pose activates only the corresponding button', () => {
  for (const [view, direction] of Object.entries(VIEW_AXES)) {
    const pose = viewRotation(direction);
    const result = projectOrientation(pose);
    assert.deepEqual(result.buttons.filter(button => button.aligned).map(button => button.view), [view]);
    assert.equal(byView(result, view).depth, 'near');
    const opposite = result.buttons.find(button => VIEW_AXES[button.view].every((value, i) => value === -direction[i]));
    assert.equal(opposite.depth, 'far');
  }
});

test('projection tracks camera roll and uses screen Y pointing down', () => {
  const topView = projectOrientation(new Quaternion());
  assert.ok(byView(topView, 'right').x > 50);
  assert.ok(byView(topView, 'front').y < 50);
  assert.equal(topView.axes[2].length, 0);
  const roll = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
  const rolled = projectOrientation(roll);
  assert.ok(byView(rolled, 'right').y > 50);
  assert.ok(byView(rolled, 'front').x > 50);
  assert.ok(Math.abs(rolled.axes[0].angle - Math.PI / 2) < 1e-6);
  assert.equal(byView(rolled, 'top').aligned, true);
});

test('diagonal view shows near and far faces without choosing a standard direction', () => {
  const result = projectOrientation(viewRotation([-1, 1, 1]));
  assert.equal(result.buttons.some(button => button.aligned), false);
  assert.deepEqual(result.buttons.filter(button => button.depth === 'near').map(button => button.view).sort(), ['front', 'left', 'top']);
  assert.deepEqual(result.buttons.filter(button => button.depth === 'far').map(button => button.view).sort(), ['back', 'bottom', 'right']);
});

test('all six touch targets remain distinct at poles, diagonals, and intermediate angles', () => {
  const rotations = Object.values(VIEW_AXES).map(viewRotation);
  for (let pitch = -4; pitch <= 4; pitch++) {
    for (let yaw = 0; yaw < 16; yaw++) {
      for (let roll = 0; roll < 8; roll++) {
        const unit = Math.PI / 8;
        rotations.push(new Quaternion().setFromEuler(new Euler(pitch * unit, yaw * unit, roll * unit)));
      }
    }
  }
  for (const rotation of rotations) {
    const { buttons } = projectOrientation(rotation);
    assert.equal(buttons.length, 6);
    for (const [index, first] of buttons.entries()) {
      assert.ok(first.x > 16 && first.x < 84 && first.y > 16 && first.y < 84);
      for (const second of buttons.slice(index + 1)) {
        const boxSeparation = Math.max(Math.abs(first.x - second.x), Math.abs(first.y - second.y));
        assert.ok(boxSeparation >= (100 / 3) - 1e-6);
      }
    }
  }
});
