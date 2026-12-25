/**
 * 地面雾光 Shader（树底暖光 → 冷蓝雾光，边缘完全淡出）
 * ---------------------------------------------------------------------------
 * 几何体是位于 y = CONFIG.ground.y 的 CircleGeometry（半径 CONFIG.ground.radius），
 * 平放在 XZ 平面上。片元着色器按「到树根中心的世界距离」径向绘制：
 *
 *   1. 暖光：树根中心一团柔和暖光（groundWarm），紧贴树底 + 一层较宽的光池，
 *      用低频噪声打散成云状，避免变成规整的圆盘；
 *   2. 冷雾：向外过渡为冷蓝雾光（groundCool），带一圈被噪声扰动的霜雾环纹
 *      与极缓慢移动的雾丝，让树“站”在雪面上而不是悬空；
 *   3. 雪面闪点：世界空间网格上的细小闪点（glintDensity），各自缓慢闪烁，
 *      只在离树较近处可见；亮度非常低，只是微光，不会盖过树；
 *   4. 边缘：径向 fade 在圆盘边界前就归零 → 任何角度都看不到圆盘轮廓。
 *
 * 颜色全部来自 palette（groundWarm / groundCool），闪点颜色也由这两者混合得到。
 * 加法混合、depthWrite:false、depthTest:true（被放在树的后面/下方，不会遮挡树与雪）。
 * 输出线性 HDR；ACES / sRGB 由 OutputPass 统一完成。
 */

export const GROUND_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const GROUND_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform float uTime;
uniform float uRadius;         // CONFIG.ground.radius（世界单位）
uniform float uIntensity;      // CONFIG.ground.intensity
uniform float uGlintDensity;   // CONFIG.ground.glintDensity
uniform vec3 uGroundWarm;
uniform vec3 uGroundCool;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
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
  vec2 p = vUv * 2.0 - 1.0;       // 圆盘归一化坐标，r=1 即圆盘边缘
  float r = length(p);
  float rw = r * uRadius;         // 到树根中心的世界距离
  float t = uTime;

  // ── 低频噪声：打散规则圆盘，形成云状 / 霜纹 ──────────────────────────────
  vec2 drift = vec2(t * 0.010, t * 0.0065);
  float n1 = fbm3(p * 2.35 + drift + vec2(3.7, 1.9));
  float n2 = vnoise(p * 5.4 - drift * 1.4 + vec2(7.3, 2.1));
  float n3 = vnoise(p * 11.0 + drift * 0.7 + vec2(1.3, 8.4));
  float wisp = smoothstep(0.34, 0.80, n1);           // 0..1 雾丝/雪缕

  // ── 1. 暖光池（树根处最亮，外围迅速衰减） ─────────────────────────────────
  float warmCore = exp(-pow(rw / 3.9, 2.0));
  float warmHot = exp(-pow(rw / 1.75, 2.0));
  float warmMod = 0.80 + 0.40 * n1 + 0.10 * (n2 - 0.5);
  vec3 warmCol = uGroundWarm * (warmCore * 0.46 + warmHot * 0.31) * warmMod;

  // ── 2. 冷蓝雾光（更宽、更淡，向外铺开） ───────────────────────────────────
  float cool = exp(-pow(rw / 8.4, 2.0));
  float mistRing = exp(-pow((rw - 6.4) / 4.0, 2.0));
  // 极缓慢的同心霜纹（在掠射角下像雪面的光纹），幅度很低。
  float ripple = 0.5 + 0.5 * sin(rw * 1.05 - t * 0.28 + n1 * 5.0);
  float coolMod = (0.72 + 0.56 * n2) * (0.86 + 0.28 * ripple);
  vec3 coolCol = uGroundCool
    * (cool * 0.46 + mistRing * 0.30 * (0.50 + 0.80 * wisp))
    * coolMod;

  vec3 col = warmCol + coolCol;

  // 少量沿雾丝分布的暖色“余温”（让暖→冷的过渡不是单纯径向对称）。
  col += uGroundWarm * wisp * warmCore * 0.10 * n3;

  // ── 3. 雪面闪点（世界空间网格，各自缓慢闪烁） ─────────────────────────────
  float gd = clamp(uGlintDensity, 0.0, 2.0);
  if (gd > 0.001) {
    vec2 wpos = p * uRadius;
    vec2 gg = wpos / 0.62;
    vec2 gc = floor(gg);
    vec2 gf = fract(gg);

    float grnd = hash21(gc + 31.7);
    float gpresent = step(grnd, 0.22 * gd);
    vec2 goff = hash22(gc + vec2(5.3, 2.9));
    vec2 gd2 = gf - (0.16 + 0.68 * goff);
    float grr = 0.052 + 0.050 * hash21(gc + 9.1);
    float gcore = exp(-dot(gd2, gd2) / (grr * grr));

    float gphase = 6.2831853 * hash21(gc + 2.2);
    float gspeed = 0.45 + 1.7 * hash21(gc + 4.4);
    float gtw = 0.5 + 0.5 * sin(t * gspeed + gphase);
    float gbright = 0.35 + 0.65 * hash21(gc + 7.7);

    // 闪点颜色由 palette 的暖/冷两色混合（偏冷白），再提亮成微弱高光。
    vec3 glintCol = mix(uGroundCool, uGroundWarm, 0.40) * 3.2;
    float gfall = exp(-rw * 0.20);
    col += glintCol * gcore * gpresent * gtw * gbright * gfall * 0.55;
  }

  // ── 4. 边缘淡出：圆盘边界之前完全归零 ─────────────────────────────────────
  col *= 1.0 - smoothstep(0.46, 0.97, r);
  col *= uIntensity;

  // 极轻的抖动，避免大面积暗部雾光出现色带。
  col += (hash21(gl_FragCoord.xy) - 0.5) * 0.0009;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;
