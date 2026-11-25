import { Quaternion, Vector3 } from 'three';

const DIRECTIONS = Object.freeze({
  front: { letter: 'A', label: '前方 A', axis: [0, 1, 0] },
  back: { letter: 'P', label: '后方 P', axis: [0, -1, 0] },
  left: { letter: 'L', label: '左侧 L', axis: [-1, 0, 0] },
  right: { letter: 'R', label: '右侧 R', axis: [1, 0, 0] },
  top: { letter: 'S', label: '上方 S', axis: [0, 0, 1] },
  bottom: { letter: 'I', label: '下方 I', axis: [0, 0, -1] }
});

export const VIEW_AXES = Object.freeze(Object.fromEntries(
  Object.entries(DIRECTIONS).map(([view, direction]) => [view, Object.freeze(direction.axis)])
));

const OPPOSITES = [['right', 'left'], ['front', 'back'], ['top', 'bottom']];
const SLOTS = [[1, 0], [1, -1], [0, -1], [-1, -1]];
const SLOT_NORMS = SLOTS.map(([x, y]) => Math.hypot(x, y));
const ALIGNMENT_LIMIT = Math.cos(2 * Math.PI / 180);

// Give each opposite pair its own two perimeter slots. True axis projections
// can overlap, but a third of the widget's width always separates these buttons.
function fitButtonSlots(projectedAxes) {
  const scores = projectedAxes.map(({ x, y }) =>
    SLOTS.map(([dx, dy], i) => (x * dx + y * dy) / SLOT_NORMS[i])
  );
  let bestScore = -Infinity;
  let bestSlots;
  for (let x = 0; x < SLOTS.length; x++) {
    for (let y = 0; y < SLOTS.length; y++) {
      if (y === x) continue;
      for (let z = 0; z < SLOTS.length; z++) {
        if (z === x || z === y) continue;
        const total = Math.abs(scores[0][x]) + Math.abs(scores[1][y]) + Math.abs(scores[2][z]);
        if (total > bestScore) {
          bestScore = total;
          bestSlots = [x, y, z];
        }
      }
    }
  }
  return bestSlots.map((slot, axis) => {
    const sign = scores[axis][slot] < 0 ? -1 : 1;
    return SLOTS[slot].map(coordinate => coordinate * sign);
  });
}

/** Camera-space axis diagram and separate, non-overlapping controls. */
export function projectOrientation(cameraQuaternion) {
  const worldToCamera = new Quaternion().copy(cameraQuaternion).invert();
  const projectedAxes = OPPOSITES.map(([positive]) => {
    const point = new Vector3(...VIEW_AXES[positive]).applyQuaternion(worldToCamera);
    return { x: point.x, y: -point.y, z: point.z };
  });

  const slots = fitButtonSlots(projectedAxes);
  return {
    axes: projectedAxes.map(({ x, y }) => ({ angle: Math.atan2(y, x), length: 36 * Math.hypot(x, y) })),
    buttons: OPPOSITES.flatMap((views, axis) => views.map((view, side) => {
      const sign = side === 0 ? 1 : -1;
      const [x, y] = slots[axis];
      const towardViewer = projectedAxes[axis].z * sign;
      return {
        view,
        x: 50 + sign * x * (100 / 3),
        y: 50 + sign * y * (100 / 3),
        depth: towardViewer > 0.15 ? 'near' : towardViewer < -0.15 ? 'far' : 'side',
        aligned: towardViewer >= ALIGNMENT_LIMIT
      };
    }))
  };
}

export function mountOrientationGizmo(root, onView) {
  const document = root.ownerDocument;
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'orientation-lines');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('aria-hidden', 'true');
  const spokes = new Map();
  for (const view of Object.keys(DIRECTIONS)) {
    const line = document.createElementNS(svgNS, 'line');
    line.setAttribute('x1', '50');
    line.setAttribute('y1', '50');
    line.setAttribute('class', 'orientation-spoke');
    svg.appendChild(line);
    spokes.set(view, line);
  }
  const hub = document.createElementNS(svgNS, 'circle');
  hub.setAttribute('cx', '50');
  hub.setAttribute('cy', '50');
  hub.setAttribute('r', '2.4');
  hub.setAttribute('class', 'orientation-hub');
  svg.appendChild(hub);

  const buttons = new Map(Object.entries(DIRECTIONS).map(([view, direction]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'orientation-direction';
    button.dataset.view = view;
    button.textContent = direction.letter;
    button.title = direction.label;
    button.setAttribute('aria-label', direction.label);
    button.addEventListener('click', () => onView(view));
    return [view, button];
  }));
  root.replaceChildren(svg, ...buttons.values());

  let lastRotation = null;
  function update(cameraQuaternion) {
    if (lastRotation?.equals(cameraQuaternion)) return;
    lastRotation ??= new Quaternion();
    lastRotation.copy(cameraQuaternion);
    const projection = projectOrientation(cameraQuaternion);
    for (const { view, x, y, depth, aligned } of projection.buttons) {
      const button = buttons.get(view);
      const spoke = spokes.get(view);
      const pressed = String(aligned);
      // Inset visual positions slightly inside the circular medallion rim while keeping projection math intact.
      const vx = 50 + (x - 50) * 0.84;
      const vy = 50 + (y - 50) * 0.84;
      button.style.setProperty('--direction-x', vx.toFixed(2) + '%');
      button.style.setProperty('--direction-y', vy.toFixed(2) + '%');
      if (button.dataset.depth !== depth) button.dataset.depth = depth;
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
      spoke.setAttribute('x2', vx.toFixed(2));
      spoke.setAttribute('y2', vy.toFixed(2));
      spoke.dataset.depth = aligned ? 'aligned' : depth;
    }
  }

  update(new Quaternion());
  return { update, dispose() { root.replaceChildren(); } };
}
