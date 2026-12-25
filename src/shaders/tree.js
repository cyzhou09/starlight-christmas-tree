/**
 * 树体光尘 Shader
 * ---------------------------------------------------------------------------
 * 同一套 shader 同时用于：
 *   · 枝层/内部雾粒子（uFlowStrength = 0）
 *   · 螺旋流光花环 + 每层枝梢亮珠（uFlowStrength > 0，沿 aFlow 有流动光脉冲）
 *
 * 每个粒子拥有独立的：色槽、尺寸、亮度、闪烁相位/频率/幅度、是否四角星芒、色温微差。
 * 顶点着色器完成：
 *   - 透视尺寸（+ 基于视深的“远小远暗”）
 *   - 独立闪烁（双正弦叠加，有明暗节奏）
 *   - 花环流光波
 * 片元着色器完成：
 *   - 柔和圆形光斑（亮核 + 柔晕）
 *   - 四角星芒（横竖长针 + 斜向短针），用于少量“星屑”
 *
 * 全部输出线性 HDR 颜色，交给 EffectComposer 的 UnrealBloomPass + OutputPass
 * （ACES + sRGB）统一处理；shader 内不重复做色调映射。
 */

export const TREE_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uPixelScale;
uniform float uSizeScale;
uniform float uTwinkle;
uniform float uGain;
uniform float uFlowStrength;
uniform float uFlowSpeed;
uniform float uFlowWaves;
uniform float uGatherProgress;
uniform float uTreeHeight;
uniform vec2 uDepthRange;
uniform vec3 uPalette[8];

attribute float aSlot;
attribute float aSize;
attribute float aBrightness;
attribute float aPhase;
attribute float aSpeed;
attribute float aTwinkle;
attribute float aFlare;
attribute float aFlow;
attribute vec3 aTint;
attribute vec3 aSeed;
attribute float aGatherDelay;
attribute float aGatherPhase;
attribute float aGatherArc;

varying vec3 vColor;
varying float vBrightness;
varying float vFlare;
varying float vOpacity;
varying float vTrail;
varying float vTrailAngle;

void main() {
  vec3 animatedPosition = position;
  float reveal = 1.0;
  float trail = 0.0;
  float trailAngle = 0.0;
  float sparkleBoost = 0.0;

  if (uFlowStrength < 0.01) {
    float localProgress = clamp((uGatherProgress - aGatherDelay) / max(0.001, 1.0 - aGatherDelay), 0.0, 1.0);
    float gather = localProgress * localProgress * (3.0 - 2.0 * localProgress);
    float orbit = aGatherPhase + (1.0 - gather) * 6.2831853 * 2.15;
    float seedRadius = length(aSeed.xz);
    float seedOrbit = aGatherPhase + uTime * (0.24 + 0.06 * aGatherArc);
    float seedMotion = 1.0 - smoothstep(0.0, 0.25, uGatherProgress);
    vec3 orbitingSeed = vec3(
      cos(seedOrbit) * seedRadius,
      aSeed.y + sin(seedOrbit * 0.73 + aPhase) * 0.86,
      sin(seedOrbit) * seedRadius
    );
    vec3 startPosition = mix(aSeed, orbitingSeed, seedMotion);
    vec3 spiralOffset = vec3(cos(orbit), sin(orbit * 0.63 + aGatherPhase), sin(orbit))
      * aGatherArc * sin(3.14159265 * gather) * (1.0 - gather * 0.22);
    animatedPosition = mix(startPosition, position, gather) + spiralOffset;
    // 树尘在轮到自己汇聚之前完全隐藏：星轨/地面光池/光柱/旋涡阶段不会被
    // 预置的树种子“透底”，画面更接近参考视频里从纯星夜逐步聚成树的干净层次。
    reveal = smoothstep(0.0, 0.14, localProgress);
    trail = (1.0 - gather) * smoothstep(0.02, 0.9, localProgress);
    trailAngle = orbit + 1.5707963;

    // 一道暖色生长前沿沿树身向上跑；粒子抵达枝层时短暂变亮，像树枝逐层通电。
    float heightNorm = clamp(position.y / max(uTreeHeight, 0.001), 0.0, 1.0);
    float growthFront = exp(-pow((heightNorm - uGatherProgress) * 12.0, 2.0));
    float arrivalFlash = exp(-pow((localProgress - 0.68) * 4.5, 2.0));
    float formationFlash = exp(-pow((uGatherProgress - 0.985) * 15.0, 2.0));
    sparkleBoost = growthFront * 0.85 + arrivalFlash * 0.80 + formationFlash * 0.34;
  } else {
    // 流光花环先从树根亮起，沿螺旋路径追着生长前沿爬到树梢。
    float ribbonArrival = aFlow * 0.78 + 0.06;
    float ribbonFront = exp(-pow((uGatherProgress - ribbonArrival) * 18.0, 2.0));
    reveal = smoothstep(aFlow * 0.78, aFlow * 0.78 + 0.21, uGatherProgress);
    sparkleBoost = ribbonFront;
  }

  vec4 mvPosition = modelViewMatrix * vec4(animatedPosition, 1.0);
  float depth = max(-mvPosition.z, 0.001);

  // 空间纵深：越远的粒子越暗、越小。uDepthRange 由相机到树心的距离动态换算，
  // 因此缩放时仍保持“前排亮、后排暗”的立体感。
  float depthFade = clamp(1.0 - smoothstep(uDepthRange.x, uDepthRange.y, depth), 0.0, 1.0);
  float depthBrightness = mix(0.40, 1.0, depthFade);
  float depthSize = mix(0.62, 1.0, depthFade);

  int slot = int(clamp(aSlot + 0.5, 0.0, 7.0));
  vec3 base = uPalette[slot] * aTint;

  // 每个粒子独立的闪烁：两个频率不同的正弦叠加，再用幂函数压出“亮一下、歇一会”的节奏。
  float phase = uTime * aSpeed + aPhase;
  float s1 = clamp(0.5 + 0.5 * sin(phase), 0.0, 1.0);
  float s2 = clamp(0.5 + 0.5 * sin(phase * 2.17 + aPhase * 1.93), 0.0, 1.0);
  // 注意：必须给 pow 的底数做 max(…, 0.0) 保护。浮点误差可能让 sin 的 0.5+0.5*sin
  // 出现极小负数，pow(负数, 小数) 在部分 GPU 上会产生 NaN；NaN 再乘以 0 仍是 NaN，
  // 会让整棵树直接不可见（这是开发时实际踩过的坑）。
  float flicker = pow(max(s1, 0.0), 2.4) * 0.72 + s2 * 0.28;
  float twinkle = 1.0 + uTwinkle * aTwinkle * (flicker - 0.38) * 1.30;

  // 花环流光：一道道光脉冲沿 aFlow（0→1）向上游走；树叶 uFlowStrength = 0。
  float flowWave = max(0.5 + 0.5 * sin(aFlow * uFlowWaves - uTime * uFlowSpeed + 0.8), 0.0);
  float flow = mix(1.0, 0.52 + 1.08 * pow(flowWave, 3.0), uFlowStrength);

  float size = aSize * uSizeScale * depthSize * (1.0 + trail * 0.72 + sparkleBoost * 0.55);
  gl_PointSize = clamp(size * uPixelScale / depth, 1.0, 128.0);

  vColor = base;
  vBrightness = aBrightness * max(twinkle, 0.0) * flow * depthBrightness * uGain * reveal
    * (1.0 + sparkleBoost * 1.65);
  vFlare = aFlare;
  vTrail = trail;
  vTrailAngle = trailAngle;

  // 每个粒子独立的透明度微差（0.70–1.0），用相位做哈希即可，无需额外属性/显存；
  // 星芒粒子保持更实一点，保证闪光清晰。加法混合下 alpha 会与颜色相乘，因此亮度有
  // 额外的自然起伏，不会像均匀点阵。
  float opacityHash = fract(sin(aPhase * 12.9898 + aSlot * 78.233) * 43758.5453);
  vOpacity = mix(0.70, 1.0, opacityHash);
  vOpacity = mix(vOpacity, 1.0, step(0.5, aFlare));

  gl_Position = projectionMatrix * mvPosition;
}
`;

export const TREE_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColor;
varying float vBrightness;
varying float vFlare;
varying float vOpacity;
varying float vTrail;
varying float vTrailAngle;

void main() {
  // gl_PointCoord: 0..1，映射到以粒子中心为原点的 [-1, 1] 方形。
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float cs = cos(vTrailAngle);
  float sn = sin(vTrailAngle);
  uv = mat2(cs, -sn, sn, cs) * uv;
  float stretch = 1.0 + vTrail * 1.8;
  uv.x /= stretch;
  uv.y *= stretch;
  float r = length(uv);
  if (r > 1.0) discard;

  // 普通粒子：亮核 + 柔晕，边缘平滑归零。
  float core = exp(-r * r * 7.0);
  float halo = exp(-r * r * 2.2) * 0.28;
  float petals = 0.0;

  if (vFlare > 0.5) {
    // 四角星芒：横竖长针 + 斜向短针。射线延伸到粒子边缘，靠 edge 淡出。
    vec2 a = abs(uv);
    float crossH = exp(-a.y * 20.0) * exp(-a.x * 1.35);
    float crossV = exp(-a.x * 20.0) * exp(-a.y * 1.35);
    float diag1 = exp(-abs(uv.x - uv.y) * 27.0) * exp(-abs(uv.x + uv.y) * 4.6);
    float diag2 = exp(-abs(uv.x + uv.y) * 27.0) * exp(-abs(uv.x - uv.y) * 4.6);
    petals = (crossH + crossV) * 0.62 + (diag1 + diag2) * 0.24;
  }

  // 注意：GLSL 的 smoothstep 要求 edge0 < edge1，所以用 1.0 - smoothstep 反向淡出。
  float edge = 1.0 - smoothstep(0.70, 1.0, r);
  float falloff = (core * 1.15 + halo + petals) * edge;

  // 核心略偏白、外晕保留主题色，让光点有“高光 + 色晕”的层次。
  vec3 col = vColor * (0.82 + 0.38 * core) * vBrightness;

  // AdditiveBlending（SRC_ALPHA, ONE）：颜色乘 alpha 后与画面相加。
  // alpha 使用每个粒子独立的 vOpacity，产生透明度差异；边缘由 falloff 保证归零。
  gl_FragColor = vec4(col * falloff, vOpacity);
}
`;
