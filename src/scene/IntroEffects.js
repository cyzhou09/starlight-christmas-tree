/**
 * IntroEffects — 出场动画的临时粒子（星轨 / 地面光环 / 金色光柱 / 旋涡 / 全屏闪爆）
 * ---------------------------------------------------------------------------
 * 节奏对照 `演示视频/关键帧分析与代码映射.md` 与 `CONFIG.intro.timeline`：
 *   0.00–1.55s  交叉星轨（4 条椭圆环、成环旋转、尾段脉冲）
 *   0.90–2.45s  地面蓝金粒子环由中心铺开，之后持续余辉（并随落款移树）
 *   1.65–2.95s  金色光柱从树根升起并向内收束
 *   2.20–7.20s  侧向粒子云 + 成束螺旋流束扫入，绕核心汇聚成树
 *   7.55–8.50s  成型后的全屏粒子闪爆
 * 中心光核/星芒、地面光池、全屏闪屏在 `IntroLights.js`（由 sky-artist 实现），
 * 树顶星爆发由 `Star.js` 的 uBurst 驱动。
 *
 * 所有粒子都在 GPU 里按阶段进度运动；CPU 只更新少量 uniform。
 * 点精灵为加法混合的线性 HDR 颜色，最终交给 UnrealBloom + OutputPass。
 */

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { mulberry32, lerp, clamp } from '../utils/random.js';

const TAU = Math.PI * 2;
const DEFAULT_COUNTS = { orbit: 2600, ground: 1700, ascent: 1300, wave: 3200, burst: 3600 };
const STREAM_COUNT = 12;

/* ── 共用片元：亮核 + 柔晕 + 轻微十字星芒 ─────────────────────────────── */
const PARTICLE_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vEnergy;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(uv, uv);
  if (r2 > 1.0) discard;
  float core = exp(-r2 * 8.0);
  float halo = exp(-r2 * 2.5) * 0.34;
  float ray = exp(-abs(uv.x) * 26.0) * exp(-abs(uv.y) * 2.4)
    + exp(-abs(uv.y) * 26.0) * exp(-abs(uv.x) * 2.4);
  float edge = 1.0 - smoothstep(0.68, 1.0, sqrt(r2));
  float glow = (core * 1.1 + halo + ray * 0.2) * edge;
  // alpha = 1：亮度全部烘焙在颜色里，避免加法混合时被 alpha 再平方一次。
  gl_FragColor = vec4(vColor * glow * vEnergy, 1.0);
}
`;

/* ── 0.00–1.55s：交叉椭圆星轨 ─────────────────────────────────────────── */
const ORBIT_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform float uPixelScale;
uniform float uCenterY;
uniform vec3 uWarm;
uniform vec3 uCool;
attribute float aAngle;
attribute float aRadius;
attribute float aInclination;
attribute float aNode;
attribute float aSpeed;
attribute float aPhase;
attribute float aSize;
attribute float aEnergy;
attribute float aTint;
varying vec3 vColor;
varying float vEnergy;

void main() {
  float angle = aAngle + uTime * aSpeed + 0.10 * sin(uTime * 0.9 + aPhase);
  // 轨道带做得更干净：小幅波动只用来让星尘有呼吸，不把椭圆扭成毛边。
  float radius = aRadius + 0.14 * sin(angle * 2.0 + aPhase) + 0.06 * sin(angle * 3.0 + aPhase * 1.7);
  vec3 p = vec3(
    cos(angle) * radius,
    sin(angle) * radius * sin(aInclination),
    sin(angle) * radius * cos(aInclination) * 0.78
  );
  float cn = cos(aNode);
  float sn = sin(aNode);
  p = vec3(cn * p.x + sn * p.z, p.y, -sn * p.x + cn * p.z);
  p.y += uCenterY + sin(angle * 1.23 + aPhase) * 0.14;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = max(-mv.z, 0.001);

  // 星轨几乎立刻显现（0–0.07 ≈ 0.11s），避免开场第一拍出现“空场”。
  float appear = smoothstep(0.0, 0.07, uProgress);
  // 尾段脉冲：约 orbit=0.66（≈1.0s）时星轨能量增强，呼应中心光核爆发。
  // 注意：GLSL pow(负数, 2.0) 是未定义行为，这里显式写成 d*d。
  float pulseD = (uProgress - 0.66) * 9.0;
  float pulse = 1.0 + 1.15 * exp(-pulseD * pulseD);
  float leave = 1.0 - smoothstep(0.84, 1.0, uProgress);
  float shimmer = 0.70 + 0.30 * (0.5 + 0.5 * sin(uTime * aSpeed * 2.1 + aPhase));
  gl_PointSize = clamp(aSize * uPixelScale / depth, 1.0, 96.0);
  // 冷白/淡蓝为底，约四成粒子带暖金；大颗粒是轨道路径上的“星珠”。
  vColor = mix(vec3(0.80, 0.89, 1.0), uWarm, smoothstep(0.55, 1.0, aTint));
  vEnergy = appear * leave * pulse * shimmer * aEnergy * 1.36;
  gl_Position = projectionMatrix * mv;
}
`;

/* ── 0.90–2.45s：地面蓝金粒子环 + 细尘（持续余辉） ───────────────────── */
const GROUND_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform float uPixelScale;
uniform float uGroundY;
uniform vec3 uWarm;
uniform vec3 uCool;
attribute float aAngle;
attribute float aRadius;
attribute float aPhase;
attribute float aSpeed;
attribute float aSize;
attribute float aEnergy;
attribute float aTint;
varying vec3 vColor;
varying float vEnergy;

void main() {
  float grow = smoothstep(0.0, 0.62, uProgress);
  float angle = aAngle + uTime * aSpeed + 0.10 * sin(uProgress * 5.0 + aPhase);
  float radius = aRadius * (0.40 + 0.60 * grow) + 0.12 * sin(angle * 3.0 + aPhase);
  vec3 p = vec3(cos(angle) * radius, uGroundY + 0.045 + 0.05 * sin(angle * 2.0 + aPhase), sin(angle) * radius);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = max(-mv.z, 0.001);
  float appear = smoothstep(0.01, 0.14, uProgress);
  // 成型后保持约 78% 的余辉，成为成品画面底部的蓝金光环。
  float hold = 1.0 - 0.22 * smoothstep(0.78, 1.0, uProgress);
  float flicker = 0.66 + 0.34 * (0.5 + 0.5 * sin(uTime * aSpeed * 3.0 + aPhase * 1.7));
  gl_PointSize = clamp(aSize * uPixelScale / depth, 1.0, 76.0);
  vColor = mix(mix(uCool, vec3(0.86, 0.94, 1.0), 0.35), uWarm, aTint);
  vEnergy = appear * hold * flicker * aEnergy * 1.12;
  gl_Position = projectionMatrix * mv;
}
`;

/* ── 1.65–2.95s：金色/冷白光柱 ───────────────────────────────────────── */
const ASCENT_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform float uPixelScale;
uniform float uBaseY;
uniform vec3 uWarm;
uniform vec3 uCool;
attribute float aAngle;
attribute float aRadius;
attribute float aHeight;
attribute float aDelay;
attribute float aPhase;
attribute float aSpeed;
attribute float aSize;
attribute float aEnergy;
attribute float aTint;
varying vec3 vColor;
varying float vEnergy;

void main() {
  float climb = smoothstep(aDelay, min(1.0, aDelay + 0.42), uProgress);
  float angle = aAngle + uTime * aSpeed + climb * 2.0;
  // 向内收得慢一点，让 6 股光柱在升起过程中保持可辨，而不是一上来就并成一根。
  float radius = aRadius * (1.0 - 0.36 * climb);
  vec3 p = vec3(
    cos(angle) * radius,
    uBaseY + 0.06 + aHeight * climb,
    sin(angle) * radius
  );
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = max(-mv.z, 0.001);
  float show = smoothstep(aDelay, min(1.0, aDelay + 0.09), uProgress);
  float leave = 1.0 - smoothstep(0.60, 0.97, uProgress);
  float shimmer = 0.72 + 0.28 * sin(uTime * aSpeed * 3.0 + aPhase);
  gl_PointSize = clamp(aSize * uPixelScale / depth * (1.0 + 0.35 * climb), 1.0, 68.0);
  // 金色为主，少量冷白粒子掺在光柱里。
  vColor = mix(uWarm, uCool, aTint * 0.26);
  vEnergy = show * leave * shimmer * aEnergy * 1.5;
  gl_Position = projectionMatrix * mv;
}
`;

/* ── 2.20–7.20s：侧向粒子云 + 成束螺旋流束 ────────────────────────────── */
const WAVE_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform float uPixelScale;
uniform vec3 uWarm;
uniform vec3 uCool;
attribute vec3 aStart;
attribute vec3 aTarget;
attribute float aDelay;
attribute float aPhase;
attribute float aSpeed;
attribute float aArc;
attribute float aSize;
attribute float aEnergy;
attribute float aTint;
varying vec3 vColor;
varying float vEnergy;

void main() {
  float local = clamp((uProgress - aDelay * 0.38) / max(0.001, 1.0 - aDelay * 0.38), 0.0, 1.0);
  float gather = local * local * (3.0 - 2.0 * local);
  float turn = aPhase + (1.0 - gather) * 6.2831853 * 1.65 + uTime * 0.10;
  // 入场更早进入弧线：用 local 而不是缓动后的 gather 控制收弧，让侧向云一出现
  // 就沿着大弧线扫过画面，而不是先在两侧聚成两团再突然收进树里。
  float damping = (1.0 - gather * 0.70) * sin(3.14159265 * local * 0.88);
  // 纵向分量比旧版更大：让两侧粒子云在画面里“翻卷”成弧，而不是水平聚成两团。
  vec3 curl = vec3(cos(turn), 0.50 * sin(turn * 0.72 + aPhase), sin(turn)) * aArc * damping;
  vec3 p = mix(aStart, aTarget, gather) + curl;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = max(-mv.z, 0.001);

  float appear = smoothstep(0.0, 0.09, local);
  float fade = 1.0 - smoothstep(0.82, 1.0, uProgress);
  float shimmer = 0.74 + 0.26 * sin(uTime * aSpeed + aPhase);
  float tail = (1.0 - gather) * 0.62;
  gl_PointSize = clamp(aSize * uPixelScale / depth * (1.0 + tail), 1.0, 82.0);
  vColor = mix(mix(uCool, vec3(0.88, 0.94, 1.0), 0.4), uWarm, aTint);
  vEnergy = appear * fade * shimmer * aEnergy * 1.12;
  gl_Position = projectionMatrix * mv;
}
`;

/* ── 7.55–8.50s：全屏粒子闪爆 ─────────────────────────────────────────── */
const BURST_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform float uPixelScale;
uniform float uCenterY;
uniform vec3 uWarm;
uniform vec3 uCool;
attribute vec3 aDirection;
attribute float aRadius;
attribute float aSize;
attribute float aPhase;
attribute float aEnergy;
attribute float aTint;
varying vec3 vColor;
varying float vEnergy;

void main() {
  float p = clamp(uProgress, 0.0, 1.0);
  float travel = 1.0 - (1.0 - p) * (1.0 - p);
  float radius = 0.35 + travel * (6.0 + aRadius * 20.0);
  vec3 center = vec3(0.0, uCenterY, 0.0);
  vec3 point = center + aDirection * radius;
  vec4 mv = modelViewMatrix * vec4(point, 1.0);
  float depth = max(-mv.z, 0.001);
  float appear = smoothstep(0.0, 0.07, p);
  float fade = 1.0 - smoothstep(0.46, 0.98, p);
  float shimmer = 0.84 + 0.16 * sin(uTime * 3.0 + aPhase);
  gl_PointSize = clamp(aSize * uPixelScale / depth, 1.0, 150.0);
  vColor = mix(uCool, uWarm, aTint);
  vEnergy = appear * fade * shimmer * aEnergy * 1.18;
  gl_Position = projectionMatrix * mv;
}
`;

function material(name, vertexShader, centerY = 0, groundY = 0) {
  return new THREE.ShaderMaterial({
    name,
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uPixelScale: { value: 1200 },
      uCenterY: { value: centerY },
      uGroundY: { value: groundY },
      uBaseY: { value: groundY },
      uWarm: { value: new THREE.Color('#ffe4ad') },
      uCool: { value: new THREE.Color('#dfeaff') },
    },
    vertexShader,
    fragmentShader: PARTICLE_FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

function points(name, geometry, shader, centerY, groundY = 0) {
  const mesh = new THREE.Points(geometry, material(name, shader, centerY, groundY));
  mesh.name = name.replace('Material', 'Particles');
  mesh.frustumCulled = false;
  return mesh;
}

function setAttributes(geometry, attributes) {
  for (const [name, array, size = 1] of attributes) {
    geometry.setAttribute(name, new THREE.BufferAttribute(array, size));
  }
  return geometry;
}

export class IntroEffects {
  /**
   * @param {object} [options]
   * @param {'high'|'medium'|'low'} [options.tier]
   */
  constructor({ tier = 'high' } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'IntroEffects';
    this.group.frustumCulled = false;
    this.items = [];

    const tree = CONFIG.tree;
    const introCfg = CONFIG.intro || {};
    const effectCfg = introCfg.effects || {};
    const baseCounts = { ...DEFAULT_COUNTS, ...(effectCfg.counts || {}) };
    const scale = effectCfg.qualityScale?.[tier] ?? 1;
    const counts = {
      orbit: Math.max(240, Math.round(baseCounts.orbit * scale)),
      ground: Math.max(240, Math.round(baseCounts.ground * scale)),
      ascent: Math.max(160, Math.round(baseCounts.ascent * scale)),
      wave: Math.max(320, Math.round(baseCounts.wave * scale)),
      burst: Math.max(400, Math.round(baseCounts.burst * scale)),
    };
    this.counts = counts;

    const centerY = tree.baseY + tree.height * 0.52;
    const baseY = tree.baseY;
    const rng = mulberry32((CONFIG.seed ^ 0x1a7e2026) >>> 0);

    // ── 0.00–1.55s：4 条倾斜、反向旋转的椭圆星轨（成环旋转 + 星珠） ───────
    {
      const n = Math.round(counts.orbit / 4) * 4;
      const arrays = {
        angle: new Float32Array(n), radius: new Float32Array(n), inclination: new Float32Array(n),
        node: new Float32Array(n), speed: new Float32Array(n), phase: new Float32Array(n),
        size: new Float32Array(n), energy: new Float32Array(n), tint: new Float32Array(n),
      };
      const ringRadii = [5.0, 6.8, 8.4, 9.6];
      // 倾角/节点交错排列：小横环、斜环、大竖环、另一条斜环，四条轨道在投影里
      // 以不同角度交叉，接近参考里的“原子轨道”结构。
      const inclinations = [0.30, 0.78, 1.16, 0.62];
      const nodes = [0.08, 0.62, 1.35, 2.15];
      const baseSpeeds = [1.00, -0.78, 0.64, -0.50];
      // 按周长分配粒子（外圈更多），四条椭圆轨道都能被清楚读出来。
      const weightSum = ringRadii.reduce((a, b) => a + b, 0);
      const ringCounts = ringRadii.map((r) => Math.floor((n * r) / weightSum));
      ringCounts[ringCounts.length - 1] += n - ringCounts.reduce((a, b) => a + b, 0);
      let cursor = 0;
      for (let ring = 0; ring < 4; ring += 1) {
        const count = ringCounts[ring];
        for (let k = 0; k < count && cursor < n; k += 1, cursor += 1) {
          const i = cursor;
          // 每圈均匀铺开（角度抖动很小），叠加少量径向抖动形成细星尘带。
          arrays.angle[i] = (k / count) * TAU + (rng() - 0.5) * 0.045;
          arrays.radius[i] = ringRadii[ring] + (rng() - 0.5) * 0.36;
          arrays.inclination[i] = inclinations[ring] + (rng() - 0.5) * 0.09;
          arrays.node[i] = nodes[ring] + (rng() - 0.5) * 0.09;
          arrays.speed[i] = baseSpeeds[ring] * (0.94 + rng() * 0.12);
          arrays.phase[i] = rng() * TAU;
          const big = rng() < 0.08;
          arrays.size[i] = big ? lerp(0.16, 0.30, Math.pow(rng(), 1.4)) : lerp(0.05, 0.125, Math.pow(rng(), 1.45));
          arrays.energy[i] = big ? lerp(1.12, 1.62, rng()) : lerp(0.55, 1.05, rng());
          arrays.tint[i] = rng() < 0.34 ? 0.68 + rng() * 0.32 : rng() * 0.34;
        }
      }
      const geometry = setAttributes(new THREE.BufferGeometry(), [
        ['position', new Float32Array(n * 3), 3],
        ['aAngle', arrays.angle], ['aRadius', arrays.radius], ['aInclination', arrays.inclination],
        ['aNode', arrays.node], ['aSpeed', arrays.speed], ['aPhase', arrays.phase],
        ['aSize', arrays.size], ['aEnergy', arrays.energy], ['aTint', arrays.tint],
      ]);
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, centerY, 0), 18);
      this._add(points('IntroOrbitMaterial', geometry, ORBIT_VERTEX, centerY), 18);
    }

    // ── 0.90–2.45s：4 层蓝金粒子环 + 细碎盘面尘埃，之后保留余辉 ─────────
    {
      const n = counts.ground;
      const ringN = Math.round(n * 0.62);
      const arrays = {
        angle: new Float32Array(n), radius: new Float32Array(n), phase: new Float32Array(n),
        speed: new Float32Array(n), size: new Float32Array(n), energy: new Float32Array(n),
        tint: new Float32Array(n),
      };
      const ringRadii = [2.4, 4.6, 7.0, 9.6];
      const ringSpeeds = [0.10, -0.08, 0.06, -0.05];
      // 内圈暖金 → 主环冰蓝 → 金环 → 外圈冷白，形成参考里的蓝金交叠。
      const ringTints = [0.86, 0.12, 0.72, 0.24];
      const perRing = Math.ceil(ringN / 4);
      for (let i = 0; i < n; i += 1) {
        if (i < ringN) {
          const ring = i % 4;
          const around = Math.floor(i / 4);
          arrays.angle[i] = (around / perRing) * TAU + (rng() - 0.5) * 0.10;
          arrays.radius[i] = ringRadii[ring] + (rng() - 0.5) * (0.34 + ring * 0.07);
          arrays.speed[i] = ringSpeeds[ring] * (0.94 + rng() * 0.12);
          arrays.size[i] = lerp(0.10, 0.27, Math.pow(rng(), 1.35));
          arrays.energy[i] = lerp(0.78, 1.30, rng());
          arrays.tint[i] = clamp(ringTints[ring] + (rng() - 0.5) * 0.22, 0, 1);
        } else {
          const dustAngle = rng() * TAU;
          const dustRadius = Math.sqrt(rng()) * 10.2 + 0.4;
          arrays.angle[i] = dustAngle;
          arrays.radius[i] = dustRadius;
          arrays.speed[i] = lerp(0.12, 0.38, rng()) * (rng() < 0.5 ? -1 : 1);
          arrays.size[i] = lerp(0.04, 0.125, Math.pow(rng(), 1.55));
          arrays.energy[i] = lerp(0.34, 0.82, rng());
          arrays.tint[i] = rng() < 0.58 ? rng() * 0.34 : 0.64 + rng() * 0.36;
        }
        arrays.phase[i] = rng() * TAU;
      }
      const geometry = setAttributes(new THREE.BufferGeometry(), [
        ['position', new Float32Array(n * 3), 3], ['aAngle', arrays.angle], ['aRadius', arrays.radius],
        ['aPhase', arrays.phase], ['aSpeed', arrays.speed], ['aSize', arrays.size],
        ['aEnergy', arrays.energy], ['aTint', arrays.tint],
      ]);
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, baseY, 0), 16);
      this._add(points('GroundIgnitionMaterial', geometry, GROUND_VERTEX, centerY, baseY), 14);
    }

    // ── 1.65–2.95s：金币色/冷白光柱从树根升起 ────────────────────────────
    {
      const n = counts.ascent;
      const arrays = {
        angle: new Float32Array(n), radius: new Float32Array(n), height: new Float32Array(n),
        delay: new Float32Array(n), phase: new Float32Array(n), speed: new Float32Array(n),
        size: new Float32Array(n), energy: new Float32Array(n), tint: new Float32Array(n),
      };
      // 6 股环绕光柱：每列有自己的基准半径，避免全部叠成一根细柱；
      // 中心仍留一股较密的金色喷泉。
      const columnRadii = [3.0, 3.8, 2.4, 4.2, 3.2, 4.0];
      for (let i = 0; i < n; i += 1) {
        const column = i % 6;
        const central = rng() < 0.18;
        arrays.angle[i] = (column / 6) * TAU + (rng() - 0.5) * 0.44;
        arrays.radius[i] = central
          ? lerp(0.25, 1.0, rng())
          : columnRadii[column] + (rng() - 0.5) * 0.5;
        arrays.height[i] = lerp(tree.height * 0.24, tree.height * 0.95, Math.pow(rng(), 0.85));
        arrays.delay[i] = lerp(0.02, 0.46, rng());
        arrays.phase[i] = rng() * TAU;
        arrays.speed[i] = lerp(0.40, 1.10, rng());
        const big = rng() < 0.09;
        arrays.size[i] = big ? lerp(0.15, 0.24, rng()) : lerp(0.06, 0.17, Math.pow(rng(), 1.35));
        arrays.energy[i] = big ? lerp(1.05, 1.45, rng()) : lerp(0.64, 1.22, rng());
        // 金色为主，只有少量冷白掺入（aTint 在 shader 里再乘 0.26）。
        arrays.tint[i] = rng() * 0.42;
      }
      const geometry = setAttributes(new THREE.BufferGeometry(), [
        ['position', new Float32Array(n * 3), 3], ['aAngle', arrays.angle], ['aRadius', arrays.radius],
        ['aHeight', arrays.height], ['aDelay', arrays.delay], ['aPhase', arrays.phase],
        ['aSpeed', arrays.speed], ['aSize', arrays.size], ['aEnergy', arrays.energy], ['aTint', arrays.tint],
      ]);
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, baseY + tree.height * 0.5, 0), 18);
      this._add(points('AscentColumnMaterial', geometry, ASCENT_VERTEX, centerY, baseY), 22);
    }

    // ── 2.20–7.20s：侧向旋涡：68% 成束螺旋流束 + 32% 外围云团 ────────────
    {
      const n = counts.wave;
      const streamN = Math.round(n * 0.72);
      const starts = new Float32Array(n * 3);
      const targets = new Float32Array(n * 3);
      const delay = new Float32Array(n);
      const phase = new Float32Array(n);
      const speed = new Float32Array(n);
      const arc = new Float32Array(n);
      const size = new Float32Array(n);
      const energy = new Float32Array(n);
      const tint = new Float32Array(n);

      // 12 条流束：左右各 4 条 + 前后各 2 条。每条流束入场时间错开、粒子延迟只做
      // 小幅抖动，于是一条流束在同一时刻会拉成一条连续的弧带；前后流束负责把
      // 旋涡填进画面中央，避免只有左右两片“帘幕”。
      const streamAngles = [
        0, Math.PI, 0, Math.PI, 0, Math.PI, 0, Math.PI,
        Math.PI / 2, -Math.PI / 2, Math.PI / 2, -Math.PI / 2,
      ];
      const streams = Array.from({ length: STREAM_COUNT }, (_, s) => ({
        side: s % 2 === 0 ? -1 : 1,
        angle: streamAngles[s] + (rng() - 0.5) * 0.55,
        delay: 0.015 + (s / STREAM_COUNT) * 0.58 + (rng() - 0.5) * 0.025,
        phase: (s % 2 === 0 ? Math.PI + 0.15 : 0.15) + s * 0.47 + (rng() - 0.5) * 0.25,
        arc: 2.3 + (s % 4) * 0.55 + rng() * 0.35,
      }));

      for (let i = 0; i < n; i += 1) {
        const h = Math.pow(rng(), 0.82);
        const targetRadius = tree.baseRadius * Math.pow(Math.max(0.035, 1 - h), tree.radiusPower)
          * Math.sqrt(rng()) * lerp(0.74, 1.04, rng());
        const theta = rng() * TAU;
        const targetY = baseY + h * tree.height;
        targets[i * 3] = Math.cos(theta) * targetRadius;
        targets[i * 3 + 1] = targetY;
        targets[i * 3 + 2] = Math.sin(theta) * targetRadius;

        if (i < streamN) {
          const st = streams[i % STREAM_COUNT];
          // 每条流束的起点落在自己的方向环上（左/右/前/后），带少量景深与高度差；
          // 同一流束内 delay 只小幅抖动，形成有方向感的弧形流带。
          const startAngle = st.angle + (rng() - 0.5) * 0.38;
          const startRadius = 7.0 + rng() * 3.8;
          starts[i * 3] = Math.cos(startAngle) * startRadius;
          starts[i * 3 + 1] = targetY + (rng() - 0.35) * 4.5;
          starts[i * 3 + 2] = Math.sin(startAngle) * startRadius * 0.86;
          delay[i] = clamp(st.delay + h * 0.10 + rng() * 0.10, 0.02, 0.90);
          phase[i] = st.phase + (rng() - 0.5) * 0.16;
          arc[i] = st.arc * (0.88 + rng() * 0.24);
        } else {
          // 云团粒子：环状分布 + 分散的入场时间，像被卷进来的星尘。
          // 起点比旧版更靠近中心（2–7.5 世界单位），让旋涡从 3s 起就能填满画面中央，
          // 而不是只有左右两片粒子帘幕。
          const startAngle = rng() * TAU;
          const startRadius = targetRadius + lerp(1.8, 7.5, rng());
          starts[i * 3] = Math.cos(startAngle) * startRadius;
          starts[i * 3 + 1] = targetY + (rng() - 0.5) * 4.2;
          starts[i * 3 + 2] = Math.sin(startAngle) * startRadius;
          delay[i] = clamp(0.03 + rng() * 0.74 + h * 0.08, 0.02, 0.90);
          phase[i] = rng() * TAU;
          arc[i] = lerp(1.15, 3.8, Math.pow(rng(), 1.25));
        }
        speed[i] = lerp(0.55, 1.45, rng());
        const big = rng() < 0.055;
        size[i] = big ? lerp(0.14, 0.24, rng()) : lerp(0.055, 0.145, Math.pow(rng(), 1.45));
        energy[i] = big ? lerp(1.0, 1.35, rng()) : lerp(0.55, 1.02, rng());
        tint[i] = rng();
      }
      const geometry = setAttributes(new THREE.BufferGeometry(), [
        ['position', new Float32Array(n * 3), 3], ['aStart', starts, 3], ['aTarget', targets, 3],
        ['aDelay', delay], ['aPhase', phase], ['aSpeed', speed], ['aArc', arc],
        ['aSize', size], ['aEnergy', energy], ['aTint', tint],
      ]);
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, centerY, 0), 30);
      this._add(points('ParticleWaveMaterial', geometry, WAVE_VERTEX, centerY), 24);
    }

    // ── 7.55–8.50s：全屏闪爆（大颗粒柔焦 + 少量细屑，朝相机/画面四周飞散） ─
    {
      const n = counts.burst;
      const direction = new Float32Array(n * 3);
      const radius = new Float32Array(n);
      const size = new Float32Array(n);
      const phase = new Float32Array(n);
      const energy = new Float32Array(n);
      const tint = new Float32Array(n);
      for (let i = 0; i < n; i += 1) {
        // 用立方体采样再归一化，z 偏正（朝相机）以铺满画面并形成近景 bokeh。
        let x = rng() * 2 - 1;
        let y = rng() * 2 - 1;
        let z = 0.10 + rng() * 1.15;
        const len = Math.hypot(x, y, z) || 1;
        direction[i * 3] = x / len;
        direction[i * 3 + 1] = y / len;
        direction[i * 3 + 2] = z / len;
        radius[i] = rng();
        const tierRoll = rng();
        if (tierRoll < 0.5) {
          size[i] = lerp(0.075, 0.16, Math.pow(rng(), 1.3));
          energy[i] = lerp(0.76, 1.22, rng());
        } else if (tierRoll < 0.84) {
          size[i] = lerp(0.16, 0.27, Math.pow(rng(), 1.2));
          energy[i] = lerp(0.58, 1.0, rng());
        } else {
          size[i] = lerp(0.28, 0.46, Math.pow(rng(), 1.2));
          energy[i] = lerp(0.48, 0.82, rng());
        }
        phase[i] = rng() * TAU;
        tint[i] = 0.12 + rng() * 0.78;
      }
      const geometry = setAttributes(new THREE.BufferGeometry(), [
        ['position', new Float32Array(n * 3), 3], ['aDirection', direction, 3],
        ['aRadius', radius], ['aSize', size], ['aPhase', phase], ['aEnergy', energy], ['aTint', tint],
      ]);
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, centerY, 0), 36);
      this._add(points('FormationBurstMaterial', geometry, BURST_VERTEX, centerY), 92);
    }
  }

  _add(mesh, renderOrder) {
    mesh.renderOrder = renderOrder;
    this.group.add(mesh);
    this.items.push(mesh);
  }

  /** 把主题调色板写入各材质；缺失 key 时保留默认色。 */
  _applyColors(uniforms, palette) {
    const warm = palette?.starRay || palette?.starHalo || palette?.groundWarm;
    const cool = palette?.snow || palette?.skyGlow || palette?.groundCool;
    if (warm) uniforms.uWarm.value.copy(warm);
    if (cool) uniforms.uCool.value.copy(cool);
  }

  /**
   * @param {number} time 场景时间（用于旋转/闪烁）
   * @param {{orbit:number, ground:number, ascent:number, wave:number, burst:number}} phases
   * @param {object} palette 主题当前色板
   * @param {number} pixelScale uPixelScale
   */
  update(time, phases, palette, pixelScale = 1200) {
    const values = phases || {};
    for (const mesh of this.items) {
      const uniforms = mesh.material.uniforms;
      uniforms.uTime.value = time;
      uniforms.uPixelScale.value = pixelScale;
      this._applyColors(uniforms, palette);
      const name = mesh.name;
      let phaseKey = 'orbit';
      if (name.includes('GroundIgnition')) phaseKey = 'ground';
      else if (name.includes('AscentColumn')) {
        // 光柱用更深的金色（starHalo），与冰蓝地面环、冷白星轨区分开。
        phaseKey = 'ascent';
        const gold = palette?.starHalo || palette?.starRay;
        if (gold) uniforms.uWarm.value.copy(gold);
      } else if (name.includes('ParticleWave')) phaseKey = 'wave';
      else if (name.includes('FormationBurst')) phaseKey = 'burst';
      uniforms.uProgress.value = values[phaseKey] ?? 0;
    }
  }

  dispose() {
    for (const mesh of this.items) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.items.length = 0;
  }
}
