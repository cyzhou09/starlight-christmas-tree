/**
 * IntroLights —— 出场动画光源层（中心光核 / 地面光池 / 全屏闪屏）
 * ---------------------------------------------------------------------------
 * 契约接口：
 *   export function createIntroLights() -> { group, update(time, camera, palette, phases), dispose() }
 *
 * Lead 用法（SceneApp 已接线）：
 *   const lights = createIntroLights();
 *   scene.add(lights.group);
 *   lights.group.position.x = 落款偏移（宽屏 +4.9 世界单位）;  // 本模块不会覆盖 group.position
 *   lights.update(elapsedSeconds, camera, palette, { orbit, ground, burst });
 *   dispose(): 释放 3 个 geometry + 3 个 material（不触碰 scene / 其他对象）。
 *
 * 三层（同一 group；每层 1 个 draw call，整组 3 个 draw call；全部
 * AdditiveBlending / depthTest:false / depthWrite:false / toneMapped:false，
 * 输出线性 HDR；ACES + sRGB 由 OutputPass 统一处理）：
 *
 *   1) 中心光核 / 星芒 / 竖向光束 —— billboard PlaneGeometry(coreSize²)
 *      局部位置 (0, tree.baseY + tree.height*0.5, 0)，朝向相机；renderOrder 60。
 *      白热核心 + 横竖长星芒 + 斜向短星芒 + 横向 anamorphic 拉丝 + 明显竖向光束
 *      + 暖金大光晕 + 冷蓝外晕 + 脉冲冲击环；不是圆球。
 *   2) 地面光池 —— CircleGeometry(poolRadius)，平放于 y = tree.baseY + 0.03；renderOrder 12。
 *      白热核心 → 冰蓝中段 → 白蓝光环 → 暖金环/金雾 → 外围冷雾；同心涟漪 +
 *      向外扩散的显影前沿亮环 + 世界空间雪面闪点；边缘完全淡出、无硬圆盘。
 *   3) 全屏闪屏 —— PlaneGeometry(2,2)，顶点直接输出 clip space（不随相机 / group 变换）；
 *      renderOrder 300。径向暖白爆闪 + 细光针 + 横向拉丝 + 大范围柔光 + 扩散冲击环；
 *      中心略偏上（树体视觉重心），aspect 修正，不拉伸。
 *
 * phases = { orbit, ground, burst }，均为 0..1（由 Lead 按真实时间线计算）：
 *   orbit  ∈ [0,1] 对应 0–1.55s（与 IntroEffects 的星轨脉冲对齐）：
 *            0–0.07 快速淡入（≈0.11s）；0.06–0.55 逐步充能；0.54–0.86 爆闪脉冲
 *            （峰值 0.66 ≈ 1.02s，与星轨脉冲同拍）；0.86–1.0 与星轨同步淡出（到 1 严格为 0）。
 *   ground ∈ [0,1] 对应 0.90–2.45s：
 *            0–0.78 由中心向外铺开（显影前沿半径 0→1.06）；0–0.45 亮度爬升，
 *            约 0.45–0.72 达到峰值，0.72–1.0 收束到 47% 余辉并保持（ground=1 时仍亮）。
 *   burst  ∈ [0,1] 对应 7.55–8.50s：
 *            0–0.22 上升，峰值在 0.38，0.78–0.95 快速退场；burst=0 与 burst≥0.95 严格为 0。
 *
 * phases 缺省：phases 整体省略时用 { orbit: 0, ground: 1, burst: 0 }（只保留地面余辉）；
 * 对象内单个 key 缺失时：orbit=0、ground=1、burst=0。
 *
 * palette（扁平 THREE.Color，与 Star/Sky/Ground 相同）：
 *   核心/闪屏：starCore（白热核心）、starRay（暖白）、starHalo（暖金）、
 *              skyGlow + auroraA（冷蓝大光晕）。
 *   地面光池：groundWarm（暖金/外缘）、groundCool（冰蓝）、starCore（白）、starHalo（金）。
 *   缺 key 保留默认主题色（THEMES.golden），不会崩溃。
 *
 * 可调项（CONFIG.intro?.lights；不存在时用默认）：
 *   coreGain（核心/光束整体亮度倍率，默认 1.0）
 *   groundGain（地面光池整体亮度倍率，默认 1.0）
 *   flashGain（全屏闪屏整体亮度倍率，默认 0.9）
 *   可选尺寸覆盖（Lead 以后若加）：coreSize（默认 18 世界单位）、poolRadius（默认 14）、
 *   poolLift（默认 0.03）。轨道脉冲时间等纯视觉常量集中在本文件顶部的 *_ENV 对象里。
 */

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { THEMES, DEFAULT_THEME } from '../themes.js';

const FALLBACK = (THEMES && THEMES[DEFAULT_THEME] && THEMES[DEFAULT_THEME].colors) || {};

/* ── 时间包络（相位进度 → 强度），与 shader 里的静态视觉常量分开，便于微调 ───────── */
const ORBIT_ENV = {
  fadeInEnd: 0.07,       // 0 → 0.07 快速淡入（≈0.11s，与星轨 appear 0–0.11 同步）
  chargeStart: 0.06,     // 充能区间
  chargeEnd: 0.55,
  chargeMin: 0.66,       // 充能起点亮度（相对稳定值）
  // 对齐 IntroEffects 星轨脉冲：orbit=0.66（≈1.02s）峰值；0.86 后与星轨一起收束
  pulseStart: 0.54,
  pulsePeak: 0.66,
  pulseEnd: 0.86,
  fadeOutStart: 0.86,    // 0.86–1.0 淡出（到 1 严格为 0）
  fadeOutEnd: 1.0,
  baseGain: 0.86,        // 稳定发光强度
  pulseGain: 0.72,       // 脉冲额外增益（峰值 ≈ 1.58 × 稳定值）
};

const GROUND_ENV = {
  revealEnd: 0.78,       // 0–0.78 由中心铺满
  brightEnd: 0.45,       // 0–0.45 亮度爬升
  settleStart: 0.72,     // 0.72–1.0 从峰值收束到余辉
  settleEnd: 1.0,
  afterglow: 0.47,       // ground=1 之后保持的余辉（≈ 峰值的 47%）
};

const BURST_ENV = {
  peak: 0.38,            // 亮度峰值位置（对应真实时间约 7.91s）
  riseEnd: 0.22,         // 0–0.22 上升
  sigma: 0.22,           // 峰值后的高斯衰减
  fadeStart: 0.78,       // 0.78–0.95 强制退场（≥0.95 严格为 0）
  fadeEnd: 0.95,
};

/* ── 小工具 ─────────────────────────────────────────────────────────────────── */
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth01 = (v) => {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
};
const smoothRange = (a, b, x) => smooth01((x - a) / (b - a));
const bump = (x, a, b, c) => smoothRange(a, b, x) * (1 - smoothRange(b, c, x));

function applyColor(uniform, value) {
  if (value === undefined || value === null) return;
  if (value.isColor === true) uniform.value.copy(value);
  else uniform.value.set(value);
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * 1. 中心光核 / 星芒 / 竖向光束
 *    p = vUv*2-1 ∈ [-1,1]，plane 半宽 = coreSize/2 世界单位。
 *    所有能量在 r→0.965 前由径向 1-smoothstep(0.74,0.965,r) 归零。
 * ═══════════════════════════════════════════════════════════════════════════════ */
const CORE_VERTEX = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CORE_FRAGMENT = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform float uTime;
uniform float uOrbitI;   // 时间包络后的整体强度
uniform float uOrbitP;   // 0..1 爆闪脉冲
uniform vec3 uCore;      // palette.starCore
uniform vec3 uRay;       // palette.starRay
uniform vec3 uHalo;      // palette.starHalo
uniform vec3 uCool;      // palette.skyGlow
uniform vec3 uCool2;     // palette.auroraA

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float px = abs(p.x);
  float py = abs(p.y);
  float t = uTime;
  float pulse = uOrbitP;

  float shimmer = 0.88 + 0.12 * sin(t * 2.3 + r * 4.0);

  // 爆发脉冲时星芒略微伸长（径向衰减变慢），亮度提高
  float rayLen = 1.0 - 0.26 * pulse;
  float rayGain = 0.72 + 0.55 * pulse;

  // ── 白热核心（紧凑）+ 外溢；脉冲时略微放大 ──────────────────────────────
  float coreScale = 1.0 + 0.20 * pulse;
  // 白核收紧：更小的白热核心 + 更小的外溢（不再是一大团白球）
  float coreTight = exp(-r * r * (260.0 / (coreScale * coreScale)));
  float coreWide = exp(-r * r * (56.0 / (coreScale * coreScale)));

  // 暖金晕 + 冷蓝大光晕：占比收小，只留贴核的一层空气，把舞台让给 4 条星轨
  float warmHalo = exp(-r * r * 14.0);
  float coolHalo = exp(-r * r * 3.2);

  // ── 星芒：横竖长芒 + 斜向短芒（极坐标细针 + 柔光两层） ───────────────────
  float cH = pow(abs(cos(ang)), 1600.0);
  float cV = pow(abs(sin(ang)), 1600.0);
  float sH = pow(abs(cos(ang)), 110.0);
  float sV = pow(abs(sin(ang)), 110.0);
  float dA = pow(abs(cos(ang - 0.785398)), 2000.0);
  float dB = pow(abs(cos(ang + 0.785398)), 2000.0);
  float sdA = pow(abs(cos(ang - 0.785398)), 130.0);
  float sdB = pow(abs(cos(ang + 0.785398)), 130.0);

  // 星芒权重相对白核上调：白核收紧后，四向长芒 / 斜芒仍然是第一眼可读的结构
  float longRay = ((cH + cV) * 1.30 + (sH + sV) * 0.32) * exp(-r * 2.05 / rayLen);
  float diagRay = ((dA + dB) * 0.85 + (sdA + sdB) * 0.17) * exp(-r * 4.4 / rayLen);

  // 横向 anamorphic 镜头拉丝：细亮芯 + 柔光带
  float anamThin = exp(-py * 96.0) * exp(-px * 2.2 / rayLen);
  float anamSoft = exp(-py * 16.0) * exp(-px * 2.5 / rayLen) * 0.28;

  // 竖向光束：细亮芯 + 柔光柱 + 极宽薄幕（比星芒更长、更醒目）
  float beamLen = (1.0 - smoothstep(0.55, 0.95, py)) * exp(-py * 0.72);
  float beam = (exp(-px * px * 2600.0) * 1.45 + exp(-px * px * 210.0) * 0.45) * beamLen;
  float beamVeil = exp(-px * px * 32.0) * (1.0 - smoothstep(0.62, 0.95, py)) * 0.06;

  // 脉冲冲击环（大幅柔化、压低：只留一层极淡的扩散光晕，不再像“画上去的大圆环”）
  float shockR = 0.17 + 0.42 * pulse;
  float shock = exp(-pow((r - shockR) / 0.050, 2.0)) * pulse;
  float corona = exp(-pow((r - 0.205) / 0.022, 2.0)) * 0.020;

  // ── 颜色（全部来自 palette） ──────────────────────────────────────────────
  vec3 white = uCore;
  vec3 warm = mix(uRay, uHalo, 0.55);
  vec3 cool = mix(uCool, uCool2, 0.40) * 2.4;

  vec3 col = vec3(0.0);
  col += white * (coreTight * 1.62 + coreWide * 0.24) * shimmer;
  col += warm * warmHalo * 0.30;
  col += cool * coolHalo * 0.085;
  col += warm * (longRay + diagRay) * rayGain;
  col += mix(white, uRay, 0.42) * (anamThin * 1.35 + anamSoft) * rayGain;
  col += mix(uRay, uCore, 0.35) * (beam * (0.86 + 0.50 * pulse) + beamVeil);
  col += mix(uCore, warm, 0.45) * (shock * 0.16 + corona);

  // 径向淡出：plane 的边与角在任何相位下都不可见
  col *= 1.0 - smoothstep(0.74, 0.965, r);
  col *= uOrbitI;

  col += (hash21(gl_FragCoord.xy) - 0.5) * 0.0009;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

/* ═══════════════════════════════════════════════════════════════════════════════
 * 2. 地面光池（CircleGeometry 平放；p = vUv*2-1，r=1 为圆盘边缘）
 * ═══════════════════════════════════════════════════════════════════════════════ */
const POOL_VERTEX = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const POOL_FRAGMENT = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform float uTime;
uniform float uReveal;   // 0..1：由中心铺开的显现进度
uniform float uPoolI;    // 0..1：亮度包络（ground=1 之后 ≈ 0.47 余辉）
uniform float uRadius;   // 光池世界半径（闪点网格用）
uniform vec3 uWarm;      // palette.groundWarm
uniform vec3 uCool;      // palette.groundCool
uniform vec3 uGold;      // palette.starHalo
uniform vec3 uWhite;     // palette.starCore

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm3(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = mat2(0.80, 0.60, -0.60, 0.80) * p * 2.03 + vec2(13.7, 5.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float t = uTime;

  // 由中心向外铺开的显现前沿（uReveal: 0→1）
  float front = uReveal * 1.06;
  float cut = 1.0 - smoothstep(front - 0.14, front, r);
  // 圆盘边缘完全淡出（r→0.985 时严格为 0）
  float edge = 1.0 - smoothstep(0.72, 0.985, r);

  // 低/中频噪声：打散同心圆，形成霜雾 / 云气质感
  vec2 drift = vec2(t * 0.016, t * 0.010);
  float n1 = fbm3(p * 2.0 + drift + vec2(3.7, 1.9));
  float n2 = vnoise(p * 5.1 - drift * 1.2 + vec2(7.3, 2.1));
  float n3 = vnoise(p * 10.6 + drift * 0.6 + vec2(1.3, 8.4));

  // 颜色：冰蓝 = groundCool 提亮 + 白；金 = groundWarm + starHalo；全部来自 palette
  vec3 white = uWhite;
  vec3 ice = uCool * 4.0 + uWhite * 0.10 + uGold * 0.04;
  vec3 gold = mix(uWarm, uGold, 0.55) * 1.12;

  // 径向层次：紧凑白热核心 → 冰蓝中段 → 白蓝光环 → 金环 → 外围冷雾。
  // 白核与金环都收小/收薄，蓝带加宽并叠细颗粒，让树根和地面粒子环能透出来。
  float coreG = exp(-pow(r / 0.155, 2.0));
  float coreHalo = exp(-pow(r / 0.29, 2.0));
  float iceBand = exp(-pow((r - 0.455) / 0.16, 2.0));
  float hotRing = exp(-pow((r - 0.525) / 0.022, 2.0));
  float goldRing = exp(-pow((r - 0.695) / 0.042, 2.0));
  float goldWide = exp(-pow((r - 0.73) / 0.13, 2.0));
  float outerHaze = exp(-pow((r - 0.82) / 0.15, 2.0));

  // 同心涟漪（很慢）+ 霜状碎裂 + 细颗粒（让蓝/金像“光尘聚成”，而不是平滑渐变）
  float ripple = 0.5 + 0.5 * sin(r * 17.0 - t * 1.45 + n1 * 3.2);
  float ripple2 = 0.5 + 0.5 * sin(r * 29.0 - t * 2.1 + n2 * 4.0 + 1.3);
  float rippleMod = 0.84 + 0.19 * ripple + 0.085 * ripple2;
  float frost = 0.78 + 0.30 * n3;
  float grain = vnoise(p * 23.0 + vec2(t * 0.22, 3.7));

  vec3 col = vec3(0.0);
  // 白核 / 金环再收 ~10–15%；冰蓝带与闪点略提，让树根与地面粒子能透出来
  col += white * (coreG * 1.36 + coreHalo * 0.20) * (0.82 + 0.34 * n1);
  col += ice * iceBand * 1.68 * (0.62 + 0.52 * n1) * (0.76 + 0.48 * grain) * rippleMod;
  col += mix(white, ice, 0.55) * hotRing * (0.74 + 0.35 * n2) * (0.88 + 0.18 * ripple);
  col += gold * goldRing * 0.80 * (0.46 + 0.80 * n2) * (0.82 + 0.32 * grain) * rippleMod;
  col += gold * goldWide * 0.16 * (0.50 + 0.75 * n1);
  col += ice * outerHaze * 0.16 * (0.45 + 0.7 * n1) * frost;

  // 显现前沿的亮环（铺开过程中可见，铺满后消失）
  float frontFade = 1.0 - smoothstep(0.80, 1.0, uReveal);
  float frontRing = exp(-pow((r - front * 0.94) / 0.030, 2.0)) * frontFade;
  float frontHalo = exp(-pow((r - front * 0.94) / 0.10, 2.0)) * frontFade;
  col += mix(white, ice, 0.55) * frontRing * 0.60;
  col += ice * frontHalo * 0.12;

  // 雪面闪点：世界空间网格（0.58 世界单位一格），金 / 冰蓝 / 白三色，各自缓慢闪烁
  vec2 wpos = p * uRadius;
  vec2 gg = wpos / 0.58;
  vec2 gc = floor(gg);
  vec2 gf = fract(gg);
  float grnd = hash21(gc + 31.7);
  float gpresent = step(grnd, 0.33);
  vec2 goff = hash22(gc + vec2(5.3, 2.9));
  vec2 gd = gf - (0.15 + 0.70 * goff);
  float grr = 0.055 + 0.055 * hash21(gc + 9.1);
  float gcore = exp(-dot(gd, gd) / (grr * grr));
  float gphase = 6.2831853 * hash21(gc + 2.2);
  float gspeed = 0.50 + 1.8 * hash21(gc + 4.4);
  float gtw = 0.40 + 0.60 * sin(t * gspeed + gphase);
  float gbright = 0.32 + 0.68 * hash21(gc + 7.7);
  float gsel = hash21(gc + 12.1);
  vec3 gcol = mix(gold, mix(ice, white, 0.65), smoothstep(0.25, 0.75, gsel));
  float gpos = smoothstep(0.12, 0.36, r) * (0.45 + 0.55 * smoothstep(0.38, 0.78, r));
  col += gcol * gcore * gpresent * gtw * gbright * gpos * 1.85;

  // 掩膜：显影前沿 cutoff + 圆盘边缘归零（无硬圆盘 / 方边界）
  col *= cut * edge;
  col *= uPoolI;

  col += (hash21(gl_FragCoord.xy) - 0.5) * 0.0008;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

/* ═══════════════════════════════════════════════════════════════════════════════
 * 3. 全屏闪屏（顶点直接输出 clip space，不随相机 / group）
 * ═══════════════════════════════════════════════════════════════════════════════ */
const FLASH_VERTEX = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FLASH_FRAGMENT = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform float uTime;
uniform float uAspect;
uniform float uBurstI;   // 0..1：时间包络（含 flashGain）
uniform float uBurstP;   // 0..1：burst 原始进度（冲击环扩散用）
uniform vec3 uCore;      // palette.starCore
uniform vec3 uRay;       // palette.starRay
uniform vec3 uHalo;      // palette.starHalo

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  // 屏幕中心略偏上（树体视觉重心）；uAspect 修正保证放射形状不被拉伸
  vec2 p = (vUv - vec2(0.5, 0.52)) * vec2(uAspect, 1.0);
  float r = length(p);
  float ang = atan(p.y, p.x);
  float t = uTime;

  // 径向爆闪：白热中心 + 暖白中层 + 大范围柔光（峰值时仍保留树/星/光池结构）
  float core = exp(-r * r * 24.0);
  float mid = exp(-r * r * 6.0);
  float wide = exp(-r * r * 1.80);

  // 横向 anamorphic 拉丝
  float streak = exp(-abs(p.y) * 46.0) * exp(-abs(p.x) * 2.9);
  float streakSoft = exp(-abs(p.y) * 12.0) * exp(-abs(p.x) * 2.3) * 0.32;

  // 细光针：3 组不同角度 / 粗细的放射针（12 / 12 / 20 根）+ 角度强度变化
  float needlesA = pow(abs(cos(ang * 6.0 + 0.35)), 90.0);
  float needlesB = pow(abs(cos(ang * 6.0 + 1.20)), 26.0);
  float needlesC = pow(abs(cos(ang * 10.0 + 0.80)), 150.0);
  float angVar = 0.62 + 0.38 * (0.5 + 0.5 * sin(ang * 5.0 + 1.7 + t * 0.6));
  float needles = (needlesA + needlesB * 0.34 + needlesC * 0.55) * exp(-r * 2.2) * angVar;

  // 扩散冲击环：随 burst 进度向外扩散，并在退场前淡出
  float ringR = 0.08 + 0.95 * smoothstep(0.02, 0.85, uBurstP);
  float ring = exp(-pow((r - ringR) / 0.030, 2.0)) * (1.0 - smoothstep(0.60, 0.92, uBurstP));

  // 低对比云雾结构（避免整屏死白）+ 四角轻微收暗
  float cloud = 0.82 + 0.36 * vnoise(p * 5.5 + vec2(t * 0.6, 1.7));
  float edge = 1.0 - 0.30 * smoothstep(0.55, 1.05, r);

  vec3 white = uCore;
  vec3 warm = mix(uRay, uHalo, 0.50);
  vec3 gold = uHalo;

  vec3 col = vec3(0.0);
  // 中心再收 ~12–15%：“让中心更透”，把金色粒子 / 树体结构让出来；射线与环保持不变
  col += white * core * 0.70;
  col += mix(white, warm, 0.55) * mid * 0.22;
  col += gold * wide * 0.070 * cloud;
  col += mix(white, warm, 0.45) * (streak * 0.40 + streakSoft * 0.26);
  col += warm * needles * 0.36;
  col += mix(white, gold, 0.5) * ring * 0.24;

  col *= edge;
  col *= uBurstI;

  col += (hash21(gl_FragCoord.xy) - 0.5) * 0.0010;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

/* ═══════════════════════════════════════════════════════════════════════════════
 * 工厂
 * ═══════════════════════════════════════════════════════════════════════════════ */
export function createIntroLights() {
  const lightsCfg = (CONFIG.intro && CONFIG.intro.lights) || {};
  const numCfg = (key, fallback) => (Number.isFinite(lightsCfg[key]) ? lightsCfg[key] : fallback);
  const coreGain = numCfg('coreGain', 1.0);
  const groundGain = numCfg('groundGain', 1.0);
  const flashGain = numCfg('flashGain', 0.9);

  const treeCfg = CONFIG.tree || {};
  const baseY = treeCfg.baseY ?? 0;
  const treeHeight = treeCfg.height ?? 0;
  const coreSize = numCfg('coreSize', 18.0);
  const poolRadius = numCfg('poolRadius', 14.0);
  const poolLift = numCfg('poolLift', 0.03);

  const coreY = baseY + treeHeight * 0.5;
  const poolY = baseY + poolLift;

  const group = new THREE.Group();
  group.name = 'IntroLights';

  const fallback = (key, hex) => new THREE.Color(FALLBACK[key] ?? hex);

  /* ── 1. 中心光核 / 星芒 / 竖向光束 ───────────────────────────────────────── */
  const coreUniforms = {
    uTime: { value: 0 },
    uOrbitI: { value: 0 },
    uOrbitP: { value: 0 },
    uCore: { value: fallback('starCore', '#fffdf4') },
    uRay: { value: fallback('starRay', '#ffe4ad') },
    uHalo: { value: fallback('starHalo', '#ffb65c') },
    uCool: { value: fallback('skyGlow', '#254d9a') },
    uCool2: { value: fallback('auroraA', '#245e94') },
  };
  const coreGeometry = new THREE.PlaneGeometry(coreSize, coreSize, 1, 1);
  const coreMaterial = new THREE.ShaderMaterial({
    name: 'IntroCoreLightMaterial',
    uniforms: coreUniforms,
    vertexShader: CORE_VERTEX,
    fragmentShader: CORE_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  const coreMesh = new THREE.Mesh(coreGeometry, coreMaterial);
  coreMesh.name = 'IntroCoreLight';
  coreMesh.frustumCulled = false;
  coreMesh.renderOrder = 60; // 在 Intro 粒子(18–24)、树、雪之上；在爆闪粒子(92)/祝福语(90)/树顶星(100)之下
  coreMesh.position.set(0, coreY, 0);
  group.add(coreMesh);

  /* ── 2. 地面光池 ──────────────────────────────────────────────────────────── */
  const poolUniforms = {
    uTime: { value: 0 },
    uReveal: { value: 0 },
    uPoolI: { value: 0 },
    uRadius: { value: poolRadius },
    uWarm: { value: fallback('groundWarm', '#c28a46') },
    uCool: { value: fallback('groundCool', '#1e3b73') },
    uGold: { value: fallback('starHalo', '#ffb65c') },
    uWhite: { value: fallback('starCore', '#fffdf4') },
  };
  const poolGeometry = new THREE.CircleGeometry(poolRadius, 96, 0, Math.PI * 2);
  const poolMaterial = new THREE.ShaderMaterial({
    name: 'IntroPoolLightMaterial',
    uniforms: poolUniforms,
    vertexShader: POOL_VERTEX,
    fragmentShader: POOL_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  const poolMesh = new THREE.Mesh(poolGeometry, poolMaterial);
  poolMesh.name = 'IntroPoolLight';
  poolMesh.frustumCulled = false;
  poolMesh.renderOrder = 12; // 在 Ground.js(-10) 之后、Intro 粒子环(14+) 之前；加法混合不受遮挡影响
  poolMesh.rotation.x = -Math.PI / 2;
  poolMesh.position.set(0, poolY, 0);
  group.add(poolMesh);

  /* ── 3. 全屏闪屏 ──────────────────────────────────────────────────────────── */
  const flashUniforms = {
    uTime: { value: 0 },
    uAspect: { value: 16 / 9 },
    uBurstI: { value: 0 },
    uBurstP: { value: 0 },
    uCore: { value: fallback('starCore', '#fffdf4') },
    uRay: { value: fallback('starRay', '#ffe4ad') },
    uHalo: { value: fallback('starHalo', '#ffb65c') },
  };
  const flashGeometry = new THREE.PlaneGeometry(2, 2, 1, 1);
  const flashMaterial = new THREE.ShaderMaterial({
    name: 'IntroFlashMaterial',
    uniforms: flashUniforms,
    vertexShader: FLASH_VERTEX,
    fragmentShader: FLASH_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  const flashMesh = new THREE.Mesh(flashGeometry, flashMaterial);
  flashMesh.name = 'IntroFullscreenFlash';
  flashMesh.frustumCulled = false;
  flashMesh.renderOrder = 300; // 透明队列最顶：盖过星芒(100)、爆闪粒子(92)、祝福语(90)
  flashMesh.matrixAutoUpdate = false; // 顶点直接进 clip space，矩阵不参与
  flashMesh.position.set(0, 0, 0);
  group.add(flashMesh);

  /* ── 颜色写入（每帧 copy，不新建 Color） ─────────────────────────────────── */
  function applyPalette(palette) {
    if (!palette) return;
    applyColor(coreUniforms.uCore, palette.starCore);
    applyColor(coreUniforms.uRay, palette.starRay);
    applyColor(coreUniforms.uHalo, palette.starHalo);
    applyColor(coreUniforms.uCool, palette.skyGlow);
    applyColor(coreUniforms.uCool2, palette.auroraA);

    applyColor(poolUniforms.uWarm, palette.groundWarm);
    applyColor(poolUniforms.uCool, palette.groundCool);
    applyColor(poolUniforms.uGold, palette.starHalo);
    applyColor(poolUniforms.uWhite, palette.starCore);

    applyColor(flashUniforms.uCore, palette.starCore);
    applyColor(flashUniforms.uRay, palette.starRay);
    applyColor(flashUniforms.uHalo, palette.starHalo);
  }

  /**
   * @param {number} time 场景时间（秒）
   * @param {THREE.PerspectiveCamera} camera
   * @param {Record<string, THREE.Color>} [palette]
   * @param {{ orbit?: number, ground?: number, burst?: number }} [phases]
   */
  function update(time, camera, palette, phases) {
    const t = Number.isFinite(time) ? time : 0;

    // phases 缺省：整体省略 → 仅保留地面余辉；对象里缺 key → orbit=0 / ground=1 / burst=0
    const orbit = clamp01(phases && phases.orbit !== undefined ? Number(phases.orbit) || 0 : 0);
    const ground = clamp01(phases && phases.ground !== undefined ? Number(phases.ground) || 0 : 1);
    const burst = clamp01(phases && phases.burst !== undefined ? Number(phases.burst) || 0 : 0);

    // 中心光核包络
    const oFadeIn = smoothRange(0, ORBIT_ENV.fadeInEnd, orbit);
    const oFadeOut = 1 - smoothRange(ORBIT_ENV.fadeOutStart, ORBIT_ENV.fadeOutEnd, orbit);
    const oCharge = ORBIT_ENV.chargeMin
      + (1 - ORBIT_ENV.chargeMin) * smoothRange(ORBIT_ENV.chargeStart, ORBIT_ENV.chargeEnd, orbit);
    const oPulse = bump(orbit, ORBIT_ENV.pulseStart, ORBIT_ENV.pulsePeak, ORBIT_ENV.pulseEnd);
    const orbitI = oFadeIn * oFadeOut * oCharge * (ORBIT_ENV.baseGain + ORBIT_ENV.pulseGain * oPulse) * coreGain;

    coreUniforms.uTime.value = t;
    coreUniforms.uOrbitI.value = orbitI;
    coreUniforms.uOrbitP.value = oPulse;

    // 地面光池包络
    const gReveal = smoothRange(0, GROUND_ENV.revealEnd, ground);
    const gBright = smoothRange(0, GROUND_ENV.brightEnd, ground);
    const gSettle = 1 - (1 - GROUND_ENV.afterglow) * smoothRange(GROUND_ENV.settleStart, GROUND_ENV.settleEnd, ground);
    const poolI = gBright * gSettle * groundGain;

    poolUniforms.uTime.value = t;
    poolUniforms.uReveal.value = gReveal;
    poolUniforms.uPoolI.value = poolI;

    // 全屏闪屏包络：b=0 或 b≥0.95 严格为 0
    let burstI = 0;
    if (burst > 0 && burst < BURST_ENV.fadeEnd) {
      const rise = smoothRange(0, BURST_ENV.riseEnd, burst);
      const decay = Math.exp(-Math.pow((burst - BURST_ENV.peak) / BURST_ENV.sigma, 2));
      const fade = 1 - smoothRange(BURST_ENV.fadeStart, BURST_ENV.fadeEnd, burst);
      burstI = rise * decay * fade * flashGain;
    }
    flashUniforms.uTime.value = t;
    flashUniforms.uBurstI.value = burstI;
    flashUniforms.uBurstP.value = burst;

    // 宽高比（全屏闪屏用；相机优先）
    if (camera && Number.isFinite(camera.aspect) && camera.aspect > 0) {
      flashUniforms.uAspect.value = camera.aspect;
    } else if (typeof window !== 'undefined' && window.innerHeight > 0) {
      flashUniforms.uAspect.value = window.innerWidth / window.innerHeight;
    }

    // billboard：光核平面始终正对相机（group 只做平移，不覆盖 group 的 position/rotation）
    if (camera) coreMesh.quaternion.copy(camera.quaternion);

    applyPalette(palette);
  }

  function dispose() {
    coreGeometry.dispose();
    coreMaterial.dispose();
    poolGeometry.dispose();
    poolMaterial.dispose();
    flashGeometry.dispose();
    flashMaterial.dispose();
  }

  return { group, update, dispose };
}
