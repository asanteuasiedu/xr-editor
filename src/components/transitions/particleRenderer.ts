import * as THREE from 'three';
import { particleTransitionConfig as config } from './particleTransitionConfig';
import type { PanoramaSample, TransitionRenderer } from './transitionTypes';

const vertexShader = `
  attribute vec3 aScatter;
  attribute vec3 aColor;
  attribute vec2 aImageUv;
  attribute float aSeed;
  attribute float aSize;
  attribute float aBrightness;
  uniform float uProgress;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec2 uPointer;
  uniform vec3 uRipple;
  uniform float uInfluence;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float settle = smoothstep(0.03 + aSeed * 0.06, 0.43 + aSeed * 0.09, uProgress);
    float motion = 1.0 - smoothstep(0.45, 0.82, uProgress);
    vec3 p = mix(aScatter, position, settle);
    p += normalize(position) * sin(uTime * 1.3 + aSeed * 23.0 + aImageUv.x * 8.0) * 0.025 * motion;
    vec4 viewPosition = modelViewMatrix * vec4(p, 1.0);
    vec4 clip = projectionMatrix * viewPosition;
    vec2 projected = clip.xy / max(0.001, clip.w);
    vec2 delta = projected - uPointer;
    float distanceToPointer = length(delta);
    float influence = exp(-distanceToPointer * distanceToPointer * 11.0) * uInfluence * motion;
    clip.xy += delta * influence * clip.w;
    float rippleAge = uTime - uRipple.z;
    float rippleDistance = length(projected - uRipple.xy);
    float ring = exp(-pow((rippleDistance - rippleAge * 0.8) * 7.0, 2.0)) * exp(-max(0.0, rippleAge) * 2.0);
    if (rippleAge >= 0.0) clip.xy += normalize(projected - uRipple.xy + vec2(0.0001)) * ring * 0.045 * motion * clip.w;
    gl_Position = clip;
    gl_PointSize = clamp((2.2 + aSize * 2.8) * uPixelRatio * (1.0 + uProgress * 0.8) * 2.3 / max(0.7, -viewPosition.z), 1.0, 18.0);
    vColor = aColor * (0.78 + aBrightness * 0.22);
    vAlpha = smoothstep(0.0, 0.16, uProgress) * (1.0 - smoothstep(0.83, 1.0, uProgress)) * (0.65 + aBrightness * 0.35);
  }
`;

const fragmentShader = `
  varying vec3 vColor;
  varying float vAlpha;
  uniform float uGlow;
  void main() {
    float r = length(gl_PointCoord - vec2(0.5)) * 2.0;
    if (r > 1.0) discard;
    float core = smoothstep(1.0, 0.1, r);
    float glow = exp(-r * r * 3.8) * uGlow;
    gl_FragColor = vec4(vColor, vAlpha * min(1.0, core + glow));
  }
`;

// This is the same inverse equirectangular projection used by Pannellum.
const reconstructionFragment = `
  precision highp float;
  uniform sampler2D uPanorama;
  uniform vec3 uView;
  uniform float uAspect;
  uniform float uProgress;
  varying vec2 vUv;
  const float PI = 3.141592653589793;
  void main() {
    vec2 point = vUv * 2.0 - 1.0;
    float vfov = 2.0 * atan(tan(uView.z * 0.5) / uAspect);
    float focal = 1.0 / tan(vfov * 0.5);
    float x = point.x * uAspect;
    float a = focal * cos(uView.y) - point.y * sin(uView.y);
    float longitude = atan(x, a) + uView.x;
    float latitude = atan(point.y * cos(uView.y) + focal * sin(uView.y), length(vec2(x, a)));
    vec2 uv = vec2(fract(longitude / (2.0 * PI) + 0.5), 0.5 - latitude / PI);
    vec3 image = texture2D(uPanorama, uv).rgb;
    float coverage = smoothstep(0.72, 0.96, uProgress);
    float grain = fract(sin(dot(floor(gl_FragCoord.xy / 3.0), vec2(12.9898, 78.233))) * 43758.5453);
    float filled = smoothstep(grain * 0.28, grain * 0.28 + 0.20, coverage);
    gl_FragColor = vec4(image, filled);
  }
`;

const reconstructionVertex = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const smooth = (start: number, end: number, value: number) => {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
};

export function createParticleRenderer(
  container: HTMLElement, sample: PanoramaSample, onContextLost: () => void
): TransitionRenderer {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: 'high-performance' });
  const resources: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(resource: T): T => { resources.push(resource); return resource; };
  let observer: ResizeObserver | null = null;
  let resizeListener: (() => void) | null = null;
  let lostListener: ((event: Event) => void) | null = null;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    observer?.disconnect();
    if (resizeListener) window.removeEventListener('resize', resizeListener);
    if (lostListener) renderer.domElement.removeEventListener('webglcontextlost', lostListener);
    for (const resource of resources) resource.dispose();
    renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    sample.canvas.width = 1; sample.canvas.height = 1;
  };
  try {
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  container.appendChild(renderer.domElement);

  const isMobile = window.matchMedia('(max-width: 800px)').matches;
  const lowPower = navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4;
  const count = lowPower ? config.lowPowerParticleCount : isMobile ? config.mobileParticleCount : config.desktopParticleCount;
  const positions = new Float32Array(count * 3);
  const scattered = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const imageUvs = new Float32Array(count * 2);
  const seeds = new Float32Array(count);
  const sizes = new Float32Array(count);
  const brightness = new Float32Array(count);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < count; i += 1) {
    const y = 1 - 2 * (i + 0.5) / count;
    const latitude = Math.asin(y);
    const longitude = ((i * goldenAngle) % (Math.PI * 2)) - Math.PI;
    const radius = Math.cos(latitude);
    const u = (longitude + Math.PI) / (Math.PI * 2);
    const v = 0.5 - latitude / Math.PI;
    const p = i * 3;
    positions[p] = radius * Math.sin(longitude);
    positions[p + 1] = y;
    positions[p + 2] = radius * Math.cos(longitude);
    const spread = 1.3 + Math.random() * 1.9;
    scattered[p] = positions[p] * spread + (Math.random() - 0.5) * 0.8;
    scattered[p + 1] = positions[p + 1] * spread + (Math.random() - 0.5) * 0.8;
    scattered[p + 2] = positions[p + 2] * spread + (Math.random() - 0.5) * 0.8;
    const imageIndex = (Math.min(sample.height - 1, Math.floor(v * sample.height)) * sample.width +
      Math.min(sample.width - 1, Math.floor(u * sample.width))) * 4;
    colors[p] = sample.pixels[imageIndex] / 255;
    colors[p + 1] = sample.pixels[imageIndex + 1] / 255;
    colors[p + 2] = sample.pixels[imageIndex + 2] / 255;
    imageUvs[i * 2] = u;
    imageUvs[i * 2 + 1] = v;
    seeds[i] = Math.random();
    sizes[i] = Math.random();
    brightness[i] = 0.65 + Math.random() * 0.35;
  }

  const geometry = track(new THREE.BufferGeometry());
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aScatter', new THREE.BufferAttribute(scattered, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aImageUv', new THREE.BufferAttribute(imageUvs, 2));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aBrightness', new THREE.BufferAttribute(brightness, 1));
  const uniforms = {
    uProgress: { value: 0 }, uTime: { value: 0 }, uPixelRatio: { value: 1 },
    uPointer: { value: new THREE.Vector2(10, 10) }, uRipple: { value: new THREE.Vector3(10, 10, -100) },
    uInfluence: { value: config.pointerInfluence }, uGlow: { value: config.glowIntensity }
  };
  const material = track(new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms,
    transparent: true, depthWrite: false, toneMapped: false }));
  const scene = new THREE.Scene();
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.01, 100);
  camera.rotation.order = 'YXZ';

  const texture = track(new THREE.CanvasTexture(sample.canvas));
  texture.flipY = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  const planeGeometry = track(new THREE.PlaneGeometry(2, 2));
  const planeUniforms = { uPanorama: { value: texture }, uView: { value: new THREE.Vector3() },
    uAspect: { value: 1 }, uProgress: { value: 0 } };
  const planeMaterial = track(new THREE.ShaderMaterial({ vertexShader: reconstructionVertex, fragmentShader: reconstructionFragment,
    uniforms: planeUniforms, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
  const planeScene = new THREE.Scene();
  planeScene.add(new THREE.Mesh(planeGeometry, planeMaterial));
  const planeCamera = new THREE.Camera();
  let width = 1;
  let height = 1;
  let pixelRatio = Math.min(window.devicePixelRatio || 1, config.maxPixelRatio);
  let drawnCount: number = count;
  let userYaw = 0;
  let userPitch = 0;
  let currentTime = 0;
  const onLost = (event: Event) => { event.preventDefault(); onContextLost(); };
  lostListener = onLost;
  renderer.domElement.addEventListener('webglcontextlost', onLost);
  const resize = () => {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    uniforms.uPixelRatio.value = pixelRatio;
  };
  observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  observer?.observe(container);
  resizeListener = resize;
  window.addEventListener('resize', resize);
  resize();

  return {
    setPointer(x, y) { uniforms.uPointer.value.set(x, y); },
    setRotation(yaw, pitch) { userYaw = yaw; userPitch = pitch; },
    ripple(x, y) { uniforms.uRipple.value.set(x, y, currentTime); },
    render(progress, elapsed, view) {
      currentTime = elapsed;
      const aspect = width / height;
      const hfov = Math.max(1, Math.min(179, view.hfov)) * Math.PI / 180;
      const vfov = 2 * Math.atan(Math.tan(hfov / 2) / aspect);
      camera.aspect = aspect;
      camera.fov = vfov * 180 / Math.PI;
      camera.updateProjectionMatrix();
      const startDistance = Math.max(1.7, 1 / (config.initialSphereScale * Math.tan(vfov / 2) * Math.min(1, aspect)));
      const travel = smooth(0.4, 0.84, progress);
      const turn = smooth(0.58, 0.84, progress);
      camera.position.set(0, 0, startDistance * (1 - travel));
      camera.rotation.y = (Math.PI - view.yaw * Math.PI / 180) * turn + userYaw * (1 - turn) + elapsed * 0.025 * (1 - turn);
      camera.rotation.x = view.pitch * Math.PI / 180 * turn + userPitch * (1 - turn);
      uniforms.uProgress.value = progress;
      uniforms.uTime.value = elapsed;
      planeUniforms.uView.value.set(view.yaw * Math.PI / 180, view.pitch * Math.PI / 180, hfov);
      planeUniforms.uAspect.value = aspect;
      planeUniforms.uProgress.value = progress;
      renderer.clear();
      renderer.render(scene, camera);
      if (progress > 0.72) renderer.render(planeScene, planeCamera);
    },
    reduceQuality() {
      drawnCount = Math.max(Math.min(count, 5000), Math.floor(drawnCount * 0.75));
      geometry.setDrawRange(0, drawnCount);
      if (pixelRatio > 1) { pixelRatio = 1; resize(); }
    },
    dispose
  };
  } catch (error) {
    dispose();
    throw error;
  }
}
