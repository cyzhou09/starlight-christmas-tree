/**
 * 雪花 / 暖色浮尘 Shader
 * ---------------------------------------------------------------------------
 * 所有运动都在顶点着色器里完成（不更新 buffer）：
 *   - 按各自速度循环下落；y 方向 mod 循环
 *   - 两路正弦叠加的左右/前后飘摆
 *   - 靠近树体中轴的粒子渐变为暖金色（像被树上的灯光照亮），远处保持冰蓝白
 *   - 远小远暗；少量大尺寸柔焦雪花（bokeh）以低透明度呈现
 * 属于克制的氛围层：数量不多、亮度低于树体、不与树顶星抢焦点。
 */

export const SNOW_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uPixelScale;
uniform float uTwinkle;
uniform float uWrapHeight;
uniform float uYMin;
uniform vec2 uDepthRange;
uniform vec3 uSnowColor;
uniform vec3 uDustColor;
uniform float uWarmRadius;
uniform float uWarmMix;
uniform float uOpacity;
uniform float uGain;

attribute vec3 aBase;    // (x, ySeed, z)
attribute vec3 aMotion;  // (fallSpeed, swayAmp, swaySpeed)
attribute float aSize;
attribute float aPhase;
attribute float aTwinkle;
attribute float aKind;   // 0..1，让少数粒子更偏暖/更亮

varying vec3 vColor;
varying float vAlpha;

void main() {
  float y = mod(aBase.y - uTime * aMotion.x, uWrapHeight);

  float swayX = aMotion.y * sin(uTime * aMotion.z + aPhase);
  float swayZ = aMotion.y * 0.6 * sin(uTime * aMotion.z * 0.73 + aPhase * 1.6 + 1.2);

  vec3 world = vec3(aBase.x + swayX, uYMin + y, aBase.z + swayZ);

  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  float depth = max(-mvPosition.z, 0.001);
  float depthFade = clamp(1.0 - smoothstep(uDepthRange.x * 0.9, uDepthRange.y * 1.1, depth), 0.0, 1.0);

  // 靠近树轴的雪花染上暖金；aKind 再加一点点随机暖度。
  float radial = length(world.xz);
  float warm = (1.0 - smoothstep(1.4, uWarmRadius, radial)) * uWarmMix;
  warm = clamp(warm + aKind * 0.14, 0.0, 1.0);
  vec3 baseColor = mix(uSnowColor, uDustColor, warm);

  // 每片雪花有很轻的闪烁，但不会像树体灯那样跳。
  float twinkle = 0.72 + 0.28 * (0.5 + 0.5 * sin(uTime * aTwinkle + aPhase * 2.3));

  // 大尺寸柔焦雪花透明度更低；越远越淡。
  float bokeh = smoothstep(0.10, 0.22, aSize);
  float alpha = uOpacity * mix(0.62, 0.30, bokeh) * twinkle * mix(0.30, 1.0, depthFade);

  gl_PointSize = clamp(aSize * uPixelScale / depth, 1.5, 90.0);

  vColor = mix(baseColor, vec3(1.0), 0.12) * mix(0.34, 1.0, depthFade) * uGain;
  vAlpha = alpha;

  gl_Position = projectionMatrix * mvPosition;
}
`;

export const SNOW_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(uv, uv);
  if (r2 > 1.0) discard;

  float r = sqrt(r2);
  // 中心稍微实一点、外围很柔，像失焦的雪片。
  float core = exp(-r2 * 3.6);
  float soft = 1.0 - smoothstep(0.30, 1.0, r);
  float edge = 1.0 - smoothstep(0.90, 1.0, r);

  float alpha = vAlpha * (0.30 * soft + 0.70 * core) * edge;
  gl_FragColor = vec4(vColor, alpha);
}
`;
