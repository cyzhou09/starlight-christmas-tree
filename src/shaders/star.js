/**
 * 树顶星芒 Shader
 * ---------------------------------------------------------------------------
 * 画面由 5 层叠成（全部在同一个 plane / 单次 draw call 内）：
 *   1. 五角星主体：IQ 的 sdStar5 SDF —— 暖白高光核心 + 金色边缘，轮廓必须清晰；
 *   2. 横竖四条长星芒：极坐标细针（sharp needle）+ 柔光束（soft beam）两层，
 *      外层柔光束负责镜头光斑般的“星芒感”，内层细针保证锋利；
 *   3. 斜向四条短星芒：同样的双层结构，衰减更快、长度更短；
 *   4. 大光晕：三层不同尺度的指数衰减光晕（贴星辉光 / 中层光晕 / 大范围薄雾）；
 *   5. 整体：轻微呼吸脉冲 + 极缓慢摆动 + 各星芒独立的细微闪烁。
 *
 * 颜色全部来自 uniforms（由 update() 每帧从主题 palette 拷贝）：
 *   uStarCore 高光核心 / uStarEdge 星形主体与暖边 / uStarRay 星芒 / uStarHalo 大光晕。
 * 输出线性 HDR（峰值 > 1，交给 UnrealBloomPass + OutputPass 统一做 ACES / sRGB），
 * shader 内不做任何色调映射或 gamma。
 *
 * 坐标：vUv ∈ [0,1]；p = vUv*2-1 ∈ [-1,1]（plane 半宽 = 1，对应 CONFIG.star.planeSize/2 世界单位）。
 * 所有能量在 r→0.965 之前由径向 fade 平滑归零，方形的四条边与四角都不会露出来。
 */

export const STAR_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const STAR_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform float uTime;
uniform float uPulseSpeed;   // 呼吸脉冲角速度（CONFIG.star.pulseSpeed）
uniform float uSwayAmp;      // 星形左右缓慢摆动的幅度（弧度，内部常量）
uniform float uSwaySpeed;    // 摆动角速度（内部常量）
uniform float uBurst;        // 树体成型时的一次性高光爆发
uniform float uVisibility;   // 树体成型后才显现的整体淡入
uniform vec3 uStarCore;
uniform vec3 uStarEdge;
uniform vec3 uStarRay;
uniform vec3 uStarHalo;

/* 五角星 SDF：外半径 r，内半径 r*rf，一个尖角朝上。
 * 参考 Inigo Quilez "sdStar5"（https://iquilezles.org/articles/distfunctions2d/）。
 * 负值在星形内部。 */
float sdStar5(in vec2 p, in float r, in float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x);

  // ── 运动：呼吸（慢 + 快两个谐波，视觉周期约 2.3–4.6 s，幅度很克制） ────────
  float pulse = 0.68 * sin(uTime * uPulseSpeed) + 0.32 * sin(uTime * uPulseSpeed * 2.0 + 1.1);
  float breath = 0.5 + 0.5 * pulse;

  // 星形主体围绕中心极缓慢地左右摆动（±2.6°），星芒保持横平竖直，
  // 因此看起来像星星在“转动 / 呼吸”，但不会破坏十字星芒的稳定构图。
  float sway = uSwayAmp * sin(uTime * uSwaySpeed);
  float cs = cos(sway);
  float sn = sin(sway);
  vec2 pr = vec2(cs * p.x - sn * p.y, sn * p.x + cs * p.y);

  // ── 1. 五角星 ────────────────────────────────────────────────────────────
  // 星形外半径 0.32（≈ 平面宽度的 16%；直径约平面 1/3），带一点呼吸缩放。
  float R = 0.320 * (1.0 + 0.028 * pulse);
  float d = sdStar5(pr, R, 0.485);
  float aa = max(fwidth(d), 0.0012) * 1.35;
  float star = smoothstep(aa, -aa, d);

  // 星形内部的“白热”区域：只集中在中心（径向衰减），五条星臂与尖端保留金色。
  // 这样即使经过 ACES + bloom，五个尖角依然能读出“金色五角星”的轮廓。
  // hotK 越大 → 白核越小；240 时白核直径约 15px（1440×900 下），不会把星臂洗白。
  float hot = exp(-r * r * 240.0);

  // ── 2. 星芒（极坐标角向分布） ─────────────────────────────────────────────
  // 横竖长星芒：|cosθ|^N / |sinθ|^N 分别在 0°、90° 附近形成极窄的针。
  float cH = abs(cos(ang));
  float cV = abs(sin(ang));
  float needleH = pow(cH, 1500.0);
  float needleV = pow(cV, 1500.0);
  float softH = pow(cH, 120.0);
  float softV = pow(cV, 120.0);

  // 斜向短星芒：四条，45° 方向。
  float dA = abs(cos(ang - 0.7853981634));
  float dB = abs(cos(ang + 0.7853981634));
  float needleD = max(pow(dA, 2100.0), pow(dB, 2100.0));
  float softD = max(pow(dA, 190.0), pow(dB, 190.0));

  // 每条星芒的细微闪烁（相位/频率错开，像镜头光斑的呼吸）。
  float shimH = 1.0 + 0.17 * sin(uTime * 1.87 + 0.6);
  float shimV = 1.0 + 0.17 * sin(uTime * 1.53 + 2.3);
  float shimD = 1.0 + 0.22 * sin(uTime * 1.21 + 4.1);

  // 径向衰减 + 边缘淡出（0.965 之前完全归零）。
  // 长星芒：针 + 柔光两层，衰减较慢 → 更长；斜向短星芒衰减快得多 → 只到一半左右。
  float fade = 1.0 - smoothstep(0.74, 0.965, r);
  float rayLong = (needleH * shimH + needleV * shimV) * 0.88 + (softH + softV) * 0.19;
  rayLong *= exp(-r * 1.75);
  rayLong *= 1.0 + uBurst * 2.25;
  float rayDiag = needleD * shimD * 0.64 + softD * shimD * 0.13;
  rayDiag *= exp(-r * 3.9);
  rayDiag *= 1.0 + uBurst * 1.65;

  // 星芒从五角星的轮廓外“射出”：星形内部不叠加星芒，五角星主体保持干净、
  // 金色不被十字高光二次洗白；同时明显降低 bloom 源面积。
  float rayMask = smoothstep(-0.02, 0.06, d);

  // ── 3. 大光晕 + 贴星暖边 ─────────────────────────────────────────────────
  // 收得比较克制：只做“星星周围的一层空气”，不再盖过星形与树顶。
  float gTight = exp(-r * r * 46.0);
  float gMid = exp(-r * r * 9.5);
  float gWide = exp(-r * r * 2.35);
  float halo = gTight * 0.34 + gMid * 0.24 + gWide * 0.22;

  // 紧贴星形轮廓的暖色边光（SDF 距离 -> 指数衰减），让星形像“烙”进光晕里。
  float edgeDist = max(d, 0.0);
  float rim = (exp(-edgeDist * 38.0) * 0.78 + exp(-edgeDist * 8.0) * 0.20) * (1.0 - star);

  // 星形主体色：以 starEdge 为主，掺一点更暖的 starHalo 做边缘 → 在 ACES 压高光后
  // 仍能读出比白核更“金”的暖色边缘（各个主题下都按 palette 自动适配）。
  vec3 edgeCol = mix(uStarEdge, uStarHalo, 0.28);

  // ── 4. 合成（加色混合） ───────────────────────────────────────────────────
  vec3 col = vec3(0.0);

  // 光晕（gWide 负责“大光晕”，峰值压得很低，所以不会把星形洗白，也不会推高 bloom）
  col += uStarHalo * halo * 0.34;

  // 五角星主体：星臂 / 尖端是“实”的金色（luminance ≈ 0.38，低于主场景 bloom 阈值
  // 0.78 也低于更严格的 0.60，不会被 bloom 二次洗白），中心过渡到白热；只有紧凑的
  // 核心（约 15px 直径，峰值 HDR ≈ 1.1）负责触发 bloom —— 这样 bloom strength
  // 0.56 与 1.1~1.95 下都不会糊成一团白，五角星始终可辨。
  vec3 starFill = mix(edgeCol * 0.56, uStarCore * 1.02, hot);
  col += starFill * star;
  col += edgeCol * rim * 0.40;

  // 星芒
  col += uStarRay * rayLong * rayMask;
  col += uStarRay * rayDiag * rayMask;

  // 整体呼吸（±10%，不会闪得刺眼）
  col *= 0.90 + 0.20 * breath;
  col *= 1.0 + uBurst * 1.75;

  // 边缘径向淡出（对所有分量再兜一次底，确保方形边界绝对不可见）。
  col *= fade;

  // 极轻的抖动，避免大光晕在暗部出现色带（线性空间，幅度极小）。
  col += (hash21(gl_FragCoord.xy) - 0.5) * 0.0012 * uVisibility;
  col *= uVisibility;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;
