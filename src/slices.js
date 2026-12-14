import { networkBaseColor } from './mesh-style.js';
import { regionLabelData, voxelToWorld, worldToVoxel } from './volume.js';

const PORCELAIN = {
  light: {
    normal: [[223, 225, 220], [214, 217, 211], [205, 209, 202], [196, 200, 193]],
    calmed: [[226, 228, 225], [220, 224, 220], [214, 218, 214], [208, 213, 209]]
  },
  dark: {
    normal: [[82, 89, 97], [92, 99, 107], [102, 110, 118], [113, 121, 129]],
    calmed: [[59, 66, 75], [65, 73, 82], [71, 80, 90], [78, 87, 97]]
  }
};

export function hexToRgb(hex) {
  const clean = String(hex || '').replace(/^#/, '');
  return [59, 108, 246].map((fallback, index) => {
    const channel = Number.parseInt(clean.slice(index * 2, index * 2 + 2), 16);
    return Number.isNaN(channel) ? fallback : channel;
  });
}

export function toSrgb(color) {
  if (!color?.getRGB) return hexToRgb(color);
  const channels = {};
  color.getRGB(channels, 'srgb');
  return [channels.r, channels.g, channels.b].map(value => Math.round(value * 255));
}

function mix(start, end, weight) {
  return start.map((value, index) => Math.round(value + (end[index] - value) * weight));
}

export function porcelainColor(id, tone, calmed) {
  // Paired atlas labels often encode hemisphere in the low bit.
  const toneIndex = (Math.imul(id, 2654435761) >>> 28) & 3;
  return PORCELAIN[tone][calmed ? 'calmed' : 'normal'][toneIndex];
}

function atlasColor(raw, style, dark) {
  if (style === 'soft') {
    return dark ? mix(raw, [74, 82, 92], 0.46) : mix(raw, [236, 238, 233], 0.44);
  }
  return raw.map(value => Math.round(dark ? value * 0.82 + 24 : value * 0.84 + 26));
}

function selectionStroke(fill, accent) {
  // A network can have the same hue as the accent. Keep the boundary visible in that case.
  const brightness = ([red, green, blue]) => 0.299 * red + 0.587 * green + 0.114 * blue;
  const level = brightness(fill);
  if (Math.abs(level - brightness(accent)) >= 90) return accent;
  return level < 128 ? [255, 255, 255] : [26, 36, 48];
}

function networkGradient(id, meta, dark) {
  const fraction = Math.max(0, Math.min(1, meta.weights.get(id) ?? 1));
  const peak = toSrgb(networkBaseColor(meta.color));
  const base = dark ? [92, 99, 107] : [223, 225, 220];
  return mix(base, peak, Math.pow(fraction, 0.65));
}

// Resolve a parcel once per redraw. Selected quantitative fills keep their data color.
export function createSlicePalette({
  tone = 'light',
  accent = '#3b6cf6',
  selectedIds = new Set(),
  colorFor,
  appearance = {}
} = {}) {
  const { style, networkColors, networkMeta, networkRegions, networkDimOthers, functionColors }
    = appearance;
  const dark = tone === 'dark';
  const background = dark ? [34, 40, 48] : [238, 241, 245];
  const lift = rgb => dark ? mix(rgb, [255, 255, 255], 0.08) : rgb;
  const highlight = lift(hexToRgb(accent));
  const heatmap = style === 'function' || functionColors?.size > 0;
  const network = networkColors?.size > 0 || networkRegions?.size > 0;
  const calmed = heatmap || network || selectedIds.size > 0;

  function parcel(id) {
    const selected = selectedIds.has(id);
    const neutral = porcelainColor(id, tone, calmed);
    if (heatmap) {
      const fill = functionColors?.has(id) ? lift(toSrgb(functionColors.get(id))) : neutral;
      return { fill, outline: selected };
    }
    if (network) {
      const member = networkRegions?.has(id);
      if (member && networkMeta?.weights && networkMeta.color) {
        return { fill: networkGradient(id, networkMeta, dark), outline: selected };
      }
      if (networkColors?.has(id)) {
        return { fill: toSrgb(networkColors.get(id)), outline: selected };
      }
      if (selected || (member && !networkDimOthers)) return { fill: highlight, solid: true };
      if (!member) return { fill: neutral };
      if (style === 'soft' || style === 'atlas') {
        return { fill: atlasColor(toSrgb(colorFor(id)), style, dark) };
      }
      return { fill: mix(neutral, highlight, 0.62) };
    }
    if (selected) return { fill: highlight, solid: true };
    if (style !== 'soft' && style !== 'atlas') return { fill: neutral };
    const color = atlasColor(toSrgb(colorFor(id)), style, dark);
    const fade = style === 'soft' ? 0.45 : 0.35;
    return { fill: calmed ? mix(color, background, fade) : color };
  }

  function colors(id) {
    const { fill, solid, outline } = parcel(id);
    if (solid) return { fill, outer: fill, seam: fill };
    if (outline) return { fill, stroke: selectionStroke(fill, highlight) };
    if (dark) {
      return {
        fill,
        outer: mix(fill, [156, 167, 180], calmed ? 0.16 : 0.24),
        seam: mix(fill, background, calmed ? 0.12 : 0.18)
      };
    }
    return {
      fill,
      outer: mix(fill, [140, 150, 162], calmed ? 0.22 : 0.26),
      seam: mix(fill, [138, 148, 160], calmed ? 0.09 : 0.13)
    };
  }

  return { background, colors };
}

function pixelColor(grid, index, x, id, colors) {
  const { width, labels } = grid;
  const left = x === 0 ? 0 : labels[index - 1];
  const right = x === width - 1 ? 0 : labels[index + 1];
  const top = labels[index - width] ?? 0;
  const bottom = labels[index + width] ?? 0;
  if (colors.stroke) {
    const edge = left !== id || right !== id || top !== id || bottom !== id;
    return edge ? colors.stroke : colors.fill;
  }
  if (!left || !right || !top || !bottom) return colors.outer;
  // Each shared edge belongs to just one pixel, even on densely labelled slices.
  if (right !== id || bottom !== id) return colors.seam;
  return colors.fill;
}

export function paintSlice(grid, palette, pixels, cache = new Map()) {
  for (let index = 0; index < grid.labels.length; index++) {
    const id = grid.labels[index];
    let color = palette.background;
    if (id !== 0) {
      if (!cache.has(id)) cache.set(id, palette.colors(id));
      color = pixelColor(grid, index, index % grid.width, id, cache.get(id));
    }
    const offset = index * 4;
    pixels[offset] = color[0];
    pixels[offset + 1] = color[1];
    pixels[offset + 2] = color[2];
    pixels[offset + 3] = 255;
  }
  return pixels;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function sliceViewport({ u, v }, min, max) {
  const horizontal = max[u] - min[u];
  const vertical = max[v] - min[v];
  const scale = 220 / Math.max(horizontal, vertical);
  const width = Math.max(1, Math.round(horizontal * scale));
  const height = Math.max(1, Math.round(vertical * scale));
  const padding = 0.055;
  const left = width * padding;
  const top = height * padding;
  const stepU = horizontal / (width - 2 * left);
  const stepV = vertical / (height - 2 * top);

  // World v increases upwards, canvas y downwards. Only clicks clamp to the volume.
  function pixelToWorld(x, y, point, clampToBounds = false) {
    point[u] = min[u] + (x - left) * stepU;
    point[v] = max[v] - (y - top) * stepV;
    if (clampToBounds) {
      point[u] = clamp(point[u], min[u], max[u]);
      point[v] = clamp(point[v], min[v], max[v]);
    }
    return point;
  }

  function worldToPixel(point) {
    return [left + (point[u] - min[u]) / stepU, top + (max[v] - point[v]) / stepV];
  }

  return { width, height, pixelToWorld, worldToPixel };
}

function drawCrosshair(ctx, viewport, world, dark) {
  const [cx, cy] = viewport.worldToPixel(world);
  const crossX = Math.floor(cx) + 0.5;
  const crossY = Math.floor(cy) + 0.5;
  ctx.strokeStyle = dark ? 'rgba(232, 240, 248, 0.36)' : 'rgba(26, 36, 48, 0.28)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, crossY);
  ctx.lineTo(crossX - 5, crossY);
  ctx.moveTo(crossX + 5, crossY);
  ctx.lineTo(viewport.width, crossY);
  ctx.moveTo(crossX, 0);
  ctx.lineTo(crossX, crossY - 5);
  ctx.moveTo(crossX, crossY + 5);
  ctx.lineTo(crossX, viewport.height);
  ctx.stroke();
}

// World RAS planes with nearest-neighbour sampling: label IDs are never interpolated.
export class SliceViews {
  constructor(root, {
    onSelect,
    colorFor,
    getTone = () => 'light',
    getAccent = () => '#3b6cf6',
    getAppearance = () => ({
      style: 'ivory',
      networkColors: null,
      networkMeta: null,
      networkRegions: null,
      networkDimOthers: false,
      functionColors: null
    })
  }) {
    this.onSelect = onSelect;
    this.colorFor = colorFor;
    this.getTone = getTone;
    this.getAccent = getAccent;
    this.getAppearance = getAppearance;
    this.world = [0, 0, 0];
    this.selected = null;
    this.selectedIds = new Set();
    this.planes = [
      { name: '轴向', nameEn: 'Axial', axis: 2, u: 0, v: 1, labels: 'APLR' },
      { name: '冠状', nameEn: 'Coronal', axis: 1, u: 0, v: 2, labels: 'SILR' },
      { name: '矢状', nameEn: 'Sagittal', axis: 0, u: 1, v: 2, labels: 'SIPA' }
    ];
    for (const plane of this.planes) this.mountPlane(root, plane);
    this.setLanguage();
  }

  mountPlane(root, plane) {
    const section = root.ownerDocument.createElement('section');
    const [top, bottom, left, right] = plane.labels;
    section.className = 'slice';
    section.innerHTML = `
      <header><h3></h3><output>—</output></header>
      <div class="slice-image">
        <canvas></canvas>
        <span class="orient top">${top}</span>
        <span class="orient bottom">${bottom}</span>
        <span class="orient left">${left}</span>
        <span class="orient right">${right}</span>
      </div>
      <input type="range">`;
    root.append(section);
    plane.el = section;
    plane.canvas = section.querySelector('canvas');
    plane.slider = section.querySelector('input');
    plane.slider.addEventListener('input', () => {
      this.world[plane.axis] = Number(plane.slider.value);
      this.render();
    });
    plane.canvas.addEventListener('click', event => this.pick(plane, event));
    plane.canvas.addEventListener('wheel', event => {
      if (!this.volume) return;
      event.preventDefault();
      const { axis } = plane;
      const delta = Math.sign(event.deltaY) * Math.min(...this.volume.spacing);
      this.world[axis] = clamp(this.world[axis] + delta, this.min[axis], this.max[axis]);
      this.render();
    }, { passive: false });
  }

  pick({ canvas, viewport }, event) {
    if (!this.volume) return;
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) * viewport.width / rect.width;
    const y = (event.clientY - rect.top) * viewport.height / rect.height;
    const point = viewport.pixelToWorld(x, y, [...this.world], true);
    this.world = point;
    this.onSelect(this.sample(point) || null, point, {
      additive: Boolean(event.shiftKey || event.ctrlKey || event.metaKey)
    });
    this.render();
  }

  setLanguage(lang = 'zh') {
    const english = lang === 'en';
    for (const { name, nameEn, el, canvas, slider } of this.planes) {
      const label = english ? nameEn : name;
      el.querySelector('h3').textContent = label;
      const action = english ? ' slice, click to select region' : '切片，单击选中脑区';
      canvas.setAttribute('aria-label', label + action);
      slider.setAttribute('aria-label', label + (english ? ' slice position' : '切片位置'));
    }
  }

  setVolume(volume) {
    this.volume = volume;
    this.selected = null;
    this.selectedIds.clear();
    this.min = [Infinity, Infinity, Infinity];
    this.max = [-Infinity, -Infinity, -Infinity];
    // All eight voxel corners matter for oblique or flipped affines.
    for (let corner = 0; corner < 8; corner++) {
      const voxel = volume.dims.map((size, axis) => (corner & (1 << axis) ? size : 0) - 0.5);
      voxelToWorld(volume, voxel).forEach((value, axis) => {
        this.min[axis] = Math.min(this.min[axis], value);
        this.max[axis] = Math.max(this.max[axis], value);
      });
    }
    this.world = this.min.map((value, axis) => (value + this.max[axis]) / 2);
    for (const plane of this.planes) {
      const { slider, canvas, axis } = plane;
      slider.min = this.min[axis];
      slider.max = this.max[axis];
      slider.step = Math.min(...volume.spacing);
      plane.grid = null;
      plane.viewport = sliceViewport(plane, this.min, this.max);
      canvas.width = plane.viewport.width;
      canvas.height = plane.viewport.height;
      canvas.style.aspectRatio = `${canvas.width}/${canvas.height}`;
      plane.ctx = canvas.getContext('2d');
      plane.image = plane.ctx.createImageData(canvas.width, canvas.height);
    }
    this.render();
  }

  sample(world, preferred){
    const [x,y,z]=worldToVoxel(this.volume,world).map(Math.round),[nx,ny,nz]=this.volume.dims;
    if(x<0||y<0||z<0||x>=nx||y>=ny||z>=nz)return 0;
    const index=x+nx*(y+ny*z);
    return preferred&&regionLabelData(this.volume,preferred)[index]===preferred?preferred:this.volume.data[index];
  }

  select(id, point, extraIds = null) {
    this.selected = id;
    this.selectedIds = new Set();
    if (id != null) this.selectedIds.add(Number(id));
    for (const item of extraIds || []) {
      const number = Number(item);
      if (Number.isFinite(number)) this.selectedIds.add(number);
    }
    if (point) {
      this.world = point.map((value, axis) => clamp(value, this.min[axis], this.max[axis]));
    }
    this.render();
  }

  labelGrid(plane) {
    const { viewport, grid, axis } = plane;
    const { width, height } = viewport;
    const axisValue = this.world[axis];
    const preferredId = this.selected;
    // Moving the crosshair in-plane does not change the labels. A preferred layer can.
    if (grid && grid.axisValue === axisValue && grid.preferredId === preferredId
      && grid.width === width && grid.height === height) {
      return grid;
    }
    const labels = new Int32Array(width * height);
    const point = [...this.world];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        viewport.pixelToWorld(x + 0.5, y + 0.5, point);
        labels[x + y * width] = this.sample(point, preferredId);
      }
    }
    plane.grid = { width, height, axisValue, preferredId, labels };
    return plane.grid;
  }

  render() {
    if (!this.volume) return;
    const tone = this.getTone();
    const palette = createSlicePalette({
      tone,
      accent: this.getAccent(),
      selectedIds: this.selectedIds,
      colorFor: this.colorFor,
      appearance: this.getAppearance()
    });
    const cache = new Map();
    for (const plane of this.planes) {
      const { ctx, image, viewport, axis, slider, el } = plane;
      paintSlice(this.labelGrid(plane), palette, image.data, cache);
      ctx.putImageData(image, 0, 0);
      drawCrosshair(ctx, viewport, this.world, tone === 'dark');
      slider.value = this.world[axis];
      const coordinate = this.world[axis].toFixed(1);
      el.querySelector('output').textContent = `${'xyz'[axis]} ${coordinate} mm`;
    }
  }
}
