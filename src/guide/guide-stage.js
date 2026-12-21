import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { loadGuide3DAssets } from './guide-assets.js';

const palettes = {
  obsidian: {
    rimColor: '#cfc5ff',
    coreColor: '#242040',
    additive: true,
    rimPower: 2.35,
    rimStrength: 0.9,
    baseOpacity: 0.04,
    diffuseStrength: 0.14,
    specStrength: 0.25,
    accent: '#8470ff',
    starAccent: '#a796ff',
    glow: '#dfd7ff',
  },
  slate: {
    rimColor: '#d2dce8',
    coreColor: '#1b2230',
    additive: true,
    rimPower: 2.35,
    rimStrength: 0.86,
    baseOpacity: 0.04,
    diffuseStrength: 0.14,
    specStrength: 0.24,
    accent: '#5490ff',
    glow: '#cfe2ff',
  },
  porcelain: {
    rimColor: '#637087',
    coreColor: '#faf8f4',
    additive: false,
    rimPower: 2,
    rimStrength: 0.36,
    baseOpacity: 0.05,
    diffuseStrength: 0.1,
    specStrength: 0.22,
    accent: '#2f54e8',
    glow: '#9eb4ff',
  },
};

function worldPoint(x, y, z) {
  // Centre the MNI frame in the viewer and change Z-up to Three's Y-up.
  return new THREE.Vector3(x, z - 12, -y - 18);
}

function makeGeometry({ positions, indices }) {
  const geometry = new THREE.BufferGeometry();
  for (let index = 0; index < positions.length; index += 3) {
    const y = positions[index + 1];
    positions[index + 1] = positions[index + 2] - 12;
    positions[index + 2] = -y - 18;
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

const vertexShader = `
      #include <clipping_planes_pars_vertex>
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPosition.xyz;
        vNormalView = normalize(normalMatrix * normal);
        #include <clipping_planes_vertex>
        gl_Position = projectionMatrix * mvPosition;
      }
    `;

function createFresnelGlassMaterial({
  rimColor,
  coreColor,
  rimPower,
  rimStrength,
  baseOpacity,
  diffuseStrength,
  specStrength,
  additive,
}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uRimColor: { value: new THREE.Color(rimColor) },
      uCoreColor: { value: new THREE.Color(coreColor) },
      uLightDir1: { value: new THREE.Vector3(-0.55, 0.72, 0.42).normalize() },
      uLightDir2: { value: new THREE.Vector3(0.68, -0.25, -0.68).normalize() },
      uRimPower: { value: rimPower },
      uRimStrength: { value: rimStrength },
      uBaseOpacity: { value: baseOpacity },
      uDiffuseStrength: { value: diffuseStrength },
      uSpecStrength: { value: specStrength },
    },
    vertexShader,
    clipping: true,
    fragmentShader: `
      #include <clipping_planes_pars_fragment>
      uniform vec3 uRimColor;
      uniform vec3 uCoreColor;
      uniform vec3 uLightDir1;
      uniform vec3 uLightDir2;
      uniform float uRimPower;
      uniform float uRimStrength;
      uniform float uBaseOpacity;
      uniform float uDiffuseStrength;
      uniform float uSpecStrength;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        #include <clipping_planes_fragment>
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, uRimPower);
        float key = max(dot(N, uLightDir1), 0.0);
        float backRim = max(dot(N, uLightDir2), 0.0);
        float spec = pow(max(dot(reflect(-uLightDir1, N), V), 0.0), 34.0);
        float foldShade = smoothstep(0.12, 0.95, key) * 0.72 + backRim * 0.28;
        vec3 col = mix(uCoreColor, uRimColor, clamp(fresnel * 1.15 + foldShade * 0.32, 0.0, 1.0));
        col += uRimColor * spec * uSpecStrength;
        float alpha = uBaseOpacity + fresnel * uRimStrength + foldShade * uDiffuseStrength;
        alpha = clamp(alpha + spec * uSpecStrength * 0.6, 0.0, 0.9);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

function createVelvetGlowMaterial({ color, rimColor, opacity = 0.92, rimPower = 2.0 }) {
  return new THREE.ShaderMaterial({
    transparent: opacity < 1,
    depthWrite: opacity >= 0.85,
    side: THREE.FrontSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uRimColor: { value: new THREE.Color(rimColor) },
      uLightDir: { value: new THREE.Vector3(-0.45, 0.76, 0.46).normalize() },
      uFillDir: { value: new THREE.Vector3(0.6, -0.35, -0.5).normalize() },
      uOpacity: { value: opacity },
      uRimPower: { value: rimPower },
    },
    vertexShader,
    clipping: true,
    fragmentShader: `
      #include <clipping_planes_pars_fragment>
      uniform vec3 uColor;
      uniform vec3 uRimColor;
      uniform vec3 uLightDir;
      uniform vec3 uFillDir;
      uniform float uOpacity;
      uniform float uRimPower;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        #include <clipping_planes_fragment>
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, uRimPower);
        float diff = max(dot(N, uLightDir), 0.0) * 0.72 + max(dot(N, uFillDir), 0.0) * 0.25 + 0.28;
        vec3 col = uColor * diff + uRimColor * fresnel * 0.62;
        gl_FragColor = vec4(col, uOpacity);
      }
    `,
  });
}

function buildAxes(container) {
  const axes = new THREE.Group();
  const origin = worldPoint(0, 0, 0);
  const labels = [];
  for (const [letter, direction, color] of [
    ['X', [1, 0, 0], '#ed647c'],
    ['Y', [0, 0, -1], '#33bc99'],
    ['Z', [0, 1, 0], '#658aff'],
  ]) {
    const vector = new THREE.Vector3(...direction);
    const arrow = new THREE.ArrowHelper(vector, origin, 105, color, 9, 5);
    for (const part of [arrow.line, arrow.cone]) {
      part.material.depthTest = false;
      part.material.transparent = true;
      part.renderOrder = 5;
    }
    axes.add(arrow);
    const label = document.createElement('strong');
    label.className = 'axis';
    label.textContent = '+' + letter;
    label.style.borderColor = color;
    container.append(label);
    labels.push({ label, point: origin.clone().addScaledVector(vector, 115) });
  }
  axes.updateLabels = (camera, width, height) => {
    for (const { label, point } of labels) {
      label.hidden = !axes.visible;
      if (!axes.visible) continue;
      const projected = point.clone().project(camera);
      label.style.left = ((1 + projected.x) * width) / 2 + 'px';
      label.style.top = ((1 - projected.y) * height) / 2 + 'px';
    }
  };
  return axes;
}

function setGlass(mesh, palette, opacity, xray) {
  const { uniforms } = mesh.material;
  const scale = opacity / 20;
  uniforms.uRimColor.value.set(palette.rimColor);
  uniforms.uCoreColor.value.set(palette.coreColor);
  const surfaceScale = xray ? 0 : scale;
  uniforms.uRimPower.value = palette.rimPower;
  uniforms.uRimStrength.value = palette.rimStrength * scale;
  uniforms.uBaseOpacity.value = palette.baseOpacity * surfaceScale;
  uniforms.uDiffuseStrength.value = palette.diffuseStrength * surfaceScale;
  uniforms.uSpecStrength.value = palette.specStrength * surfaceScale;
  mesh.material.blending = palette.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
}

const swatches = {
  frontal: '#3885dd',
  parietal: '#57abc1',
  occipital: '#ec926f',
  temporal: '#cc7964',
  cerebellum: '#84b9a4',
  insula: '#ebb46e',
  deep: '#336a96',
};

function updatePart(mesh, model, palette, clip) {
  const { key, kind, hemi, lobe, center } = mesh.userData;
  const settings = model.settings;
  const side = hemi === 'l' ? -1 : 1;
  const singleSide = side < 0 ? 'left' : 'right';
  mesh.visible = settings
    ? kind === 'lobe' && ['both', singleSide].includes(settings.hemisphereMode)
    : model.highlights.includes(key);
  if (!mesh.visible) return;

  const ghost = !settings && key.startsWith('star_') && key.endsWith('_r');
  const deep = settings?.shellStyle === 'xray' && !['insula', 'deep'].includes(lobe);
  const material = mesh.material;
  const color = material.uniforms.uColor.value;
  color.set(settings?.accentColor || palette.accent);
  if (!settings && palette.starAccent && key.startsWith('star_')) {
    color.set(palette.starAccent);
  }
  if (settings && settings.colorStyle !== 'ivory') {
    color.lerp(new THREE.Color(swatches[lobe]), settings.colorStyle === 'atlas' ? 1 : 0.46);
  }
  material.uniforms.uRimColor.value.set(palette.glow);
  let alpha = palette.additive ? 0.88 : 0.96;
  if (ghost) alpha = 0.3;
  if (deep) alpha = 0.075;
  material.uniforms.uOpacity.value = alpha;
  material.depthWrite = alpha > 0.8;
  material.wireframe = Boolean(settings?.wireframe);
  material.clippingPlanes = clip;
  mesh.renderOrder = material.depthWrite ? 1 : 2;
  mesh.position.set(0, 0, 0);
  if (settings) {
    mesh.position
      .copy(worldPoint(...center))
      .normalize()
      .multiplyScalar(settings.explode * 0.48);
    mesh.position.x += (side * settings.hemisphereSplit) / 2;
  }
}

function createStage(container, renderer, assets) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(25, 1, 1, 4000);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const narrow = matchMedia('(max-width: 960px)');
  const axes = buildAxes(container);
  scene.add(axes);
  const shellGeometry = makeGeometry(assets.shell);
  const shells = [-1, 1].map((side) => {
    const shell = new THREE.Mesh(shellGeometry, createFresnelGlassMaterial(palettes.obsidian));
    shell.renderOrder = 3;
    shell.userData.side = side;
    scene.add(shell);
    return shell;
  });
  const parts = Object.values(assets.meshes).map((data) => {
    const material = createVelvetGlowMaterial({ color: '#8470ff', rimColor: '#dfd7ff' });
    const mesh = new THREE.Mesh(makeGeometry(data), material);
    mesh.userData = data;
    scene.add(mesh);
    return mesh;
  });

  let slot;
  let controls;
  let model;
  let animation;
  let lastTime;
  let destination;
  let distance;
  let width;
  let height;
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  function draw() {
    if (!slot?.isConnected || !width || !height) return;
    renderer.render(scene, camera);
    axes.updateLabels(camera, width, height);
    window.__GUIDE_STAGE_READY__ = true;
  }

  function animate(time) {
    if (!destination) return;
    const elapsed = Math.min(time - lastTime, 64);
    lastTime = time;
    const direction = camera.position.clone().normalize();
    const arc = new THREE.Quaternion().setFromUnitVectors(direction, destination);
    const rotation = new THREE.Quaternion().slerp(arc, 1 - Math.exp(-elapsed / 145));
    direction.applyQuaternion(rotation);
    camera.position.copy(direction).multiplyScalar(distance);
    camera.lookAt(0, 0, 0);
    draw();
    if (direction.angleTo(destination) > 0.001) {
      animation = requestAnimationFrame(animate);
    } else {
      destination = null;
    }
  }

  function resize() {
    if (!slot?.isConnected || container.hidden) return;
    const bounds = container.getBoundingClientRect();
    const frame = slot.getBoundingClientRect();
    const resized = width !== bounds.width || height !== bounds.height;
    width = bounds.width;
    height = bounds.height;
    if (!width || !height || !frame.width || !frame.height) return;
    if (resized) renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Shift the optical centre to the empty grid cell, including after font or dock reflow.
    if (narrow.matches) {
      camera.clearViewOffset();
    } else {
      const shiftX = width / 2 - (frame.left - bounds.left + frame.width / 2);
      const shiftY = height / 2 - (frame.top - bounds.top + frame.height / 2);
      camera.setViewOffset(width, height, shiftX, shiftY, width, height);
    }
    const settings = model.settings;
    let radius = model.axes ? 148 : 99;
    if (settings) radius += settings.explode * 0.43 + settings.hemisphereSplit * 0.45;
    const span = Math.min(frame.width, frame.height);
    distance = (1.08 * radius * height) / (span * Math.sin(THREE.MathUtils.degToRad(12.5)));
    camera.position.setLength(distance);
    camera.updateProjectionMatrix();
    draw();
  }

  function stop() {
    cancelAnimationFrame(animation);
    destination = null;
  }

  function show(nextSlot, nextModel, theme) {
    const reset = model?.pose !== nextModel.pose;
    model = nextModel;
    if (nextSlot !== slot) {
      if (slot) observer.unobserve(slot);
      controls?.dispose();
      slot = nextSlot;
      observer.observe(slot);
      controls = new OrbitControls(camera, slot);
      controls.enableZoom = false;
      controls.enablePan = false;
      controls.addEventListener('start', stop);
      controls.addEventListener('change', draw);
    }
    if (reset) {
      stop();
      const goal = new THREE.Vector3(...model.pose).normalize();
      if (!distance || reduced.matches) {
        camera.position.copy(goal);
        camera.lookAt(0, 0, 0);
      } else {
        destination = goal;
        lastTime = performance.now();
        animation = requestAnimationFrame(animate);
      }
    }
    axes.visible = Boolean(model.axes);
    const palette = palettes[theme];
    const settings = model.settings;
    const clip = [];
    if (settings && settings.clipX < 100) {
      const limit = 75 + settings.explode * 0.48 + settings.hemisphereSplit / 2;
      clip.push(new THREE.Plane(new THREE.Vector3(-1, 0, 0), limit * (settings.clipX / 50 - 1)));
    }
    for (const mesh of parts) updatePart(mesh, model, palette, clip);
    for (const shell of shells) {
      const side = shell.userData.side;
      const split = settings && (settings.hemisphereMode !== 'both' || settings.hemisphereSplit);
      const hemisphere = side < 0 ? 'left' : 'right';
      shell.visible = split ? ['both', hemisphere].includes(settings.hemisphereMode) : side < 0;
      shell.position.x = split ? (side * settings.hemisphereSplit) / 2 : 0;
      shell.material.clippingPlanes = [...clip];
      if (split) {
        const normal = new THREE.Vector3(side, 0, 0);
        shell.material.clippingPlanes.push(new THREE.Plane(normal, -settings.hemisphereSplit / 2));
      }
      const opacity = settings?.shellOpacity ?? model.shellOpacity;
      setGlass(shell, palette, opacity, settings?.shellStyle === 'xray');
    }
    resize();
  }
  return { show, stop };
}

export function mountGuideStage(container) {
  let stage;
  let request;
  let failed = false;

  async function start() {
    try {
      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.localClippingEnabled = true;
      container.append(renderer.domElement);
      const assets = await loadGuide3DAssets();
      stage = createStage(container, renderer, assets);
    } catch (error) {
      console.warn('Guide 3D unavailable', error);
      failed = true;
    }
    refresh();
  }

  function refresh() {
    if (!request) return;
    const { slot, model, theme, lang } = request;
    if (failed) {
      slot.textContent =
        lang === 'zh'
          ? '三维模型暂时不可用。请检查网络或启用 WebGL 2 后刷新。'
          : '3D unavailable. Check your connection or enable WebGL 2 and reload.';
      return;
    }
    stage?.show(slot, model, theme);
  }

  let started = false;
  return (slot, model, theme, lang) => {
    container.hidden = !slot;
    if (!slot) {
      request = null;
      stage?.stop();
      return;
    }
    request = { slot, model, theme, lang };
    if (!started) {
      started = true;
      start();
    } else {
      refresh();
    }
  };
}
