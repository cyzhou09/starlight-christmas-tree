/**
 * ParticleGreeting — 用字体轮廓采样出的两行粒子祝福语。
 * 文字几何仅生成一次；可见度、主题色和位置由 SceneApp 的开场动画驱动。
 */

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { mulberry32, clamp, lerp } from '../utils/random.js';

const VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uPixelScale;
uniform float uOpacity;
uniform float uProgress;
uniform float uGain;
attribute float aSize;
attribute float aPhase;
attribute float aSpeed;
attribute float aBrightness;
attribute vec3 aSeed;
attribute float aDelay;
attribute float aArc;
varying float vBrightness;

void main() {
  float localProgress = clamp((uProgress - aDelay * 0.34) / max(0.001, 1.0 - aDelay * 0.34), 0.0, 1.0);
  float gather = localProgress * localProgress * (3.0 - 2.0 * localProgress);
  float orbit = aPhase + (1.0 - gather) * 6.2831853 * 1.18;
  vec3 spiral = vec3(cos(orbit), sin(orbit * 0.72 + aPhase), sin(orbit))
    * aArc * sin(3.14159265 * gather) * (1.0 - gather * 0.2);
  vec3 animatedPosition = position + aSeed * (1.0 - gather) + spiral;
  vec4 mvPosition = modelViewMatrix * vec4(animatedPosition, 1.0);
  float depth = max(-mvPosition.z, 0.001);
  float twinkle = 0.78 + 0.22 * (0.5 + 0.5 * sin(uTime * aSpeed + aPhase));
  float reveal = smoothstep(0.0, 0.20, localProgress);
  gl_PointSize = clamp(aSize * uPixelScale / depth, 1.0, 34.0);
  vBrightness = aBrightness * twinkle * uOpacity * reveal * uGain;
  gl_Position = projectionMatrix * mvPosition;
}
`;

const FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColor;
varying float vBrightness;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float core = exp(-r * r * 8.0);
  float halo = exp(-r * r * 2.2) * 0.28;
  float edge = 1.0 - smoothstep(0.72, 1.0, r);
  float glow = (core * 1.15 + halo) * edge;
  gl_FragColor = vec4(uColor * vBrightness * glow, vBrightness * edge);
}
`;

function sampleGreeting() {
  const canvas = document.createElement('canvas');
  canvas.width = 1400;
  canvas.height = 360;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 142px Georgia, "Times New Roman", serif';
  ctx.fillText('Merry Christmas', canvas.width / 2, 116, 1320);
  ctx.font = '600 96px Georgia, "Times New Roman", serif';
  ctx.fillText('2026', canvas.width / 2, 278, 700);

  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const points = [];
  const step = 5;
  const worldWidth = 9.4;
  const worldHeight = 2.42;
  const rng = mulberry32(20261225 ^ 0x58a31d);

  for (let y = 0; y < canvas.height; y += step) {
    for (let x = 0; x < canvas.width; x += step) {
      const alpha = pixels[(y * canvas.width + x) * 4 + 3];
      if (alpha < 110 || rng() > 0.78) continue;
      points.push({
        x: ((x / canvas.width) - 0.5) * worldWidth + (rng() - 0.5) * 0.025,
        y: (0.5 - y / canvas.height) * worldHeight + (rng() - 0.5) * 0.025,
        size: lerp(0.045, 0.078, Math.pow(rng(), 1.35)),
        phase: rng() * Math.PI * 2,
        speed: lerp(0.45, 1.55, rng()),
        brightness: lerp(0.66, 1.08, rng()),
        seedX: (rng() - 0.5) * 11.5,
        seedY: (rng() - 0.5) * 4.8,
        seedZ: (rng() - 0.5) * 2.8,
        delay: rng() * 0.62,
        arc: lerp(0.48, 1.75, rng()),
      });
    }
  }

  if (!points.length) return null;
  const positions = new Float32Array(points.length * 3);
  const sizes = new Float32Array(points.length);
  const phases = new Float32Array(points.length);
  const speeds = new Float32Array(points.length);
  const brightness = new Float32Array(points.length);
  const seeds = new Float32Array(points.length * 3);
  const delays = new Float32Array(points.length);
  const arcs = new Float32Array(points.length);
  points.forEach((point, i) => {
    positions[i * 3] = point.x;
    positions[i * 3 + 1] = point.y;
    positions[i * 3 + 2] = (rng() - 0.5) * 0.04;
    sizes[i] = point.size;
    phases[i] = point.phase;
    speeds[i] = point.speed;
    brightness[i] = point.brightness;
    seeds[i * 3] = point.seedX;
    seeds[i * 3 + 1] = point.seedY;
    seeds[i * 3 + 2] = point.seedZ;
    delays[i] = point.delay;
    arcs[i] = point.arc;
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geometry.setAttribute('aBrightness', new THREE.BufferAttribute(brightness, 1));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  geometry.setAttribute('aDelay', new THREE.BufferAttribute(delays, 1));
  geometry.setAttribute('aArc', new THREE.BufferAttribute(arcs, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 12);
  return geometry;
}

export class ParticleGreeting {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'ParticleGreeting';
    this.group.frustumCulled = false;
    this.progress = 0;
    this.wideLayout = true;

    const geometry = sampleGreeting();
    if (!geometry) {
      this.points = null;
      return;
    }

    this.material = new THREE.ShaderMaterial({
      name: 'ParticleGreetingMaterial',
      uniforms: {
        uTime: { value: 0 },
        uPixelScale: { value: 1200 },
        uOpacity: { value: 0 },
        uProgress: { value: 0 },
        uGain: { value: 1 },
        uColor: { value: new THREE.Color('#ffe6b3') },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.name = 'ParticleGreetingPoints';
    this.points.frustumCulled = false;
    this.points.renderOrder = 90;
    this.group.add(this.points);
  }

  setLayout(aspect, targetY, progress) {
    this.progress = clamp(progress, 0, 1);
    const layout = CONFIG.intro?.layout || {};
    this.wideLayout = aspect >= (layout.wideAspect ?? 1.18);
    if (this.wideLayout) {
      // 宽屏落款（对齐参考视频的结尾构图）：标题在左，树在右；
      // 粒子祝福语落在左侧标题下方，并随 progress 轻微上浮/左移。
      const x = layout.wideGreetingX ?? -6.0;
      const y = targetY + (layout.wideGreetingYOffset ?? 0.35);
      this.group.position.set(x - 0.7 * (1 - this.progress), y - 0.12 * (1 - this.progress), 0);
      this.group.scale.setScalar(layout.wideGreetingScale ?? 0.92);
      if (this.material) this.material.uniforms.uGain.value = 1.0;
    } else {
      // 手机竖屏：树保持居中；祝福语在树下方汇聚，与最下层枝粒留出间距。
      // 两行字放大后落在光池亮区上，适当提亮粒子以保证可读性。
      const y = layout.narrowGreetingY ?? -2.45;
      this.group.position.set(0, lerp(y - 0.45, y, this.progress), 0);
      this.group.scale.setScalar(layout.narrowGreetingScale ?? 0.70);
      if (this.material) this.material.uniforms.uGain.value = 1.18;
    }
  }

  update(time, camera, palette, pixelScale = 1200) {
    if (!this.material) return;
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uPixelScale.value = pixelScale;
    this.material.uniforms.uOpacity.value = this.progress;
    this.material.uniforms.uProgress.value = this.progress;
    const color = palette?.starRay || palette?.foliage?.[2];
    if (color) this.material.uniforms.uColor.value.copy(color);
    if (camera) this.group.quaternion.copy(camera.quaternion);
  }

  dispose() {
    this.points?.geometry?.dispose();
    this.material?.dispose();
  }
}
