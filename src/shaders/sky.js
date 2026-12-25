/**
 * 全屏深夜空背景 Shader（单次 draw call）
 * ---------------------------------------------------------------------------
 * 顶点着色器直接把 PlaneGeometry(2,2) 的顶点输出到 clip space，不参与相机矩阵，
 * 因此无论相机如何旋转 / 缩放，天空都稳定铺满整个画面（而且跟随 resize 自适应）。
 * 片元着色器全部是屏幕空间计算（vUv + uAspect），不随相机移动。
 *
 * 层次（自底向上）：
 *   1. 午夜渐变：skyBottom（近黑）→ skyMid（深蓝）→ skyTop（更深的蓝黑）；
 *   2. 低饱和深蓝辉光 skyGlow：画面中上部、树的后方，范围大但亮度低；
 *   3. 树后 / 下方的克制暖光 skyWarm：只在树根附近透出一点温度；
 *   4. 极低对比的极光 / 星云帘 auroraA/auroraB：4 层 fbm 域扭曲，缓慢漂移，
 *      仅出现在画面上半部，越靠顶越淡；
 *   5. 稀疏星点：屏幕空间哈希星场，按「屏幕高度」划分网格并用 uAspect 修正 x，
 *      所以任何宽高比下星点都是圆的、密度按面积一致；两层（细尘 + 少量亮星）
 *      各自闪烁，线性亮度控制在 bloom 阈值附近，只有最亮的一小撮会被辉光晕开；
 *   6. 四角压暗（vignette）+ 细颗粒抖动（dither，抑制暗部渐变色带）。
 *
 * 颜色全部来自 palette（skyTop / skyMid / skyBottom / skyGlow / skyWarm /
 * auroraA / auroraB）；星点为中性冷白（契约允许白色星点）。
 * 输出线性 HDR；最终 ACES / sRGB 由 OutputPass 完成。
 */

export const SKY_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  // 直接输出 clip space：不受相机 / 场景变换影响，永远铺满整个视口。
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const SKY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform float uTime;
uniform float uAspect;
uniform float uStarDensity;   // CONFIG.sky.starDensity
uniform float uStarTwinkle;   // CONFIG.sky.starTwinkle
uniform float uAuroraStrength;// CONFIG.sky.auroraStrength
uniform float uGlowStrength;  // CONFIG.sky.glowStrength
uniform float uVignette;      // CONFIG.sky.vignette
uniform vec3 uSkyTop;
uniform vec3 uSkyMid;
uniform vec3 uSkyBottom;
uniform vec3 uSkyGlow;
uniform vec3 uSkyWarm;
uniform vec3 uAuroraA;
uniform vec3 uAuroraB;

/* ── 哈希 / 噪声 ─────────────────────────────────────────────────────────── */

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

/* 值噪声（quintic 插值，足够平滑，避免出现格点方向性）。 */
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

/* 3 层 fbm（性能与柔和度折中；极光不需要更高频的细节）。 */
float fbm3(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = mat2(0.80, 0.60, -0.60, 0.80) * p * 2.03 + vec2(17.3, 9.1);
    a *= 0.5;
  }
  return v;
}

/* 一层屏幕空间星点。
 * sp 为「以屏幕高度为单位、已做宽高比修正」的网格坐标（* 网格数）。
 * 每个格子最多一颗星：存在概率 density，位置 / 大小 / 闪烁相位 / 速度由哈希决定。
 * 星点用高斯核绘制，半径以「格子」为单位 → 在像素上约 1–3 px，不会被 bloom 糊成大片。 */
float starField(vec2 sp, float density, float seed) {
  vec2 cell = floor(sp);
  vec2 f = fract(sp);

  float rnd = hash21(cell + seed);
  float present = step(rnd, density);

  vec2 off = hash22(cell + seed * 2.17);
  vec2 d = f - (0.18 + 0.64 * off);
  float rr = 0.050 + 0.080 * hash21(cell + seed * 3.7);
  float core = exp(-dot(d, d) / (rr * rr));

  float phase = 6.2831853 * hash21(cell + seed * 5.1);
  float speed = 0.35 + 1.55 * hash21(cell + seed * 7.3);
  // 闪烁：在 1 与 (1 - 0.46*twinkle) 之间缓慢呼吸；uStarTwinkle=0 时完全静止。
  float tw = 1.0 - 0.46 * clamp(uStarTwinkle, 0.0, 1.6) * (0.5 + 0.5 * sin(uTime * speed + phase));
  float bright = 0.35 + 0.65 * hash21(cell + seed * 9.9);

  return present * core * tw * bright;
}

void main() {
  vec2 uv = vUv;
  // 以屏幕高度为 1、按宽高比修正的坐标：图案不会被拉伸。
  vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);
  float t = uTime;

  // ── 1. 午夜渐变 ──────────────────────────────────────────────────────────
  vec3 col = mix(uSkyBottom, uSkyMid, smoothstep(0.02, 0.44, uv.y));
  col = mix(col, uSkyTop, smoothstep(0.46, 1.0, uv.y));

  // ── 2. 树后深蓝辉光（画面中上部，一大一小两层，边缘非常柔） ──────────────
  vec2 gp = p - vec2(0.0, 0.075);
  float glowCore = exp(-gp.x * gp.x * 3.4 - gp.y * gp.y * 9.0);
  float glowWide = exp(-gp.x * gp.x * 1.35 - gp.y * gp.y * 3.1);
  col += uSkyGlow * (glowCore * 0.20 + glowWide * 0.085) * uGlowStrength;

  // ── 3. 树后 / 下方的克制暖光 ──────────────────────────────────────────────
  vec2 wp = p - vec2(0.0, -0.245);
  float warm = exp(-wp.x * wp.x * 5.5 - wp.y * wp.y * 20.0);
  col += uSkyWarm * warm * 0.17 * uGlowStrength;

  // 地平线附近一点点冷雾（让底部不完全是死黑）。
  float haze = exp(-pow((uv.y - 0.20) / 0.16, 2.0));
  col += uSkyGlow * haze * 0.045 * uGlowStrength;

  // ── 4. 极光 / 星云帘（非常低对比） ────────────────────────────────────────
  float au = clamp(uAuroraStrength, 0.0, 2.0);
  if (au > 0.001) {
    vec2 q = vec2(p.x * 1.15, p.y * 1.9);
    vec2 drift = vec2(t * 0.007, t * 0.0025);

    // 域扭曲：两层 fbm 得到缓慢流动的“云气”形状。
    float w1 = fbm3(q * 1.25 + drift + vec2(3.1, 7.7));
    float w2 = fbm3(q * 1.25 + vec2(-drift.y, drift.x) + vec2(11.4, 1.9));
    vec2 qq = q + (vec2(w1, w2) - 0.5) * 1.15;

    // 竖向帘幕：横向拉出细长条纹，叠一层更大的形状。
    float streak = fbm3(vec2(qq.x * 2.6, qq.y * 1.15 - t * 0.006));
    float curtain = smoothstep(0.43, 0.78, streak * 0.72 + w1 * 0.28);

    // 只出现在上半部（uv.y ≈ 0.52–0.87 最强），越靠顶越淡，不压住顶边。
    float band = smoothstep(0.02, 0.19, p.y) * (1.0 - smoothstep(0.37, 0.52, p.y));

    vec3 ac = mix(uAuroraA, uAuroraB, smoothstep(0.36, 0.68, w2));
    col += ac * curtain * band * 0.20 * au;

    // 大尺度星云薄雾：更淡、更柔，给天空一点“空气感”。
    float neb = fbm3(q * 0.62 + drift * 0.6 + vec2(5.0, 2.0));
    float nebMask = smoothstep(0.04, 0.34, p.y);
    col += mix(uAuroraB, uAuroraA, neb) * (neb * neb) * 0.10 * nebMask * au;
  }

  // ── 5. 星点（两层；网格按屏幕高度划分，宽高比修正后星点保持圆形） ─────────
  float dens = clamp(uStarDensity, 0.0, 3.0);
  vec2 sph = vec2(uv.x * uAspect, uv.y);

  // 细尘：较密、很暗；亮星：稀疏、更亮（接近 / 略超 bloom 阈值，闪烁时偶尔晕开一点）。
  float fine = starField(sph * 86.0, 0.016 * dens, 13.7);
  float bright = starField(sph * 37.0 + vec2(4.3, 1.7), 0.010 * dens, 71.3);

  // 中性冷白；只在极暗处可见。
  vec3 starTint = vec3(0.86, 0.93, 1.0);
  col += starTint * (fine * 0.34 + bright * 1.18);

  // ── 6. 暗角 + 抖动 ─────────────────────────────────────────────────────────
  vec2 vd = uv - 0.5;
  float vr = length(vd * vec2(1.0, 0.92));
  col *= 1.0 - uVignette * 0.52 * smoothstep(0.28, 0.78, vr);

  // 细颗粒抖动：线性空间幅度极小（约 1–2 个 sRGB LSB），主要作用是打散暗部渐变色带。
  float dn = hash21(gl_FragCoord.xy * 1.37 + 7.1) - 0.5;
  col += dn * 0.0022;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;
