/**
 * 装饰球 Shader（两层，共用同一份几何体）
 * ---------------------------------------------------------------------------
 * Core  : 法线混合的“玻璃球”着色 —— 上半球受光、菲涅尔边缘光、锐利高光点；
 *         不是简单亮斑，远看是一颗颗有体积的圣诞球。
 * Halo  : 加法混合的大尺寸柔光晕，把球体周围的暗部轻轻照亮。
 *
 * 每个球带独立的色槽、尺寸、呼吸相位/速度、色温微差；
 * 闪烁强度滑杆只对球体周围的呼吸/光晕做很克制的调制，避免装饰球抢走树体星光的戏。
 */

export const ORNAMENT_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uPixelScale;
uniform float uTwinkle;
uniform float uHaloScale;
uniform float uHaloIntensity;
uniform float uGain;
uniform float uGatherProgress;
uniform vec2 uDepthRange;
uniform vec3 uPalette[5];

attribute float aSlot;
attribute float aSize;
attribute float aPhase;
attribute float aSpeed;
attribute vec3 aTint;

varying vec3 vColor;
varying float vBrightness;
varying float vReveal;

void main() {
  int slot = int(clamp(aSlot + 0.5, 0.0, 4.0));
  vec3 base = uPalette[slot] * aTint;

  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float depth = max(-mvPosition.z, 0.001);
  float depthFade = clamp(1.0 - smoothstep(uDepthRange.x, uDepthRange.y, depth), 0.0, 1.0);

  // 每颗球有很慢的呼吸；uTwinkle 增强时也只是微微更亮一点。
  float breath = 0.5 + 0.5 * sin(uTime * aSpeed + aPhase);
  float shimmer = 1.0 + uTwinkle * 0.24 * (breath - 0.5);

  gl_PointSize = clamp(aSize * uHaloScale * uPixelScale / depth, 1.0, 512.0);

  vColor = base;
  float reveal = smoothstep(0.38, 0.70, uGatherProgress);
  vBrightness = mix(0.62, 1.0, depthFade) * shimmer * uHaloIntensity * uGain * reveal;
  vReveal = reveal;

  gl_Position = projectionMatrix * mvPosition;
}
`;

export const ORNAMENT_CORE_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColor;
varying float vBrightness;
varying float vReveal;

void main() {
  // 将点精灵的方形坐标映射为球面法线；gl_PointCoord.y 向下，这里翻成 y 向上。
  vec2 p = vec2(gl_PointCoord.x * 2.0 - 1.0, 1.0 - gl_PointCoord.y * 2.0);
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;

  float z = sqrt(max(0.0, 1.0 - r2));
  vec3 n = vec3(p.x, p.y, z);

  // 左上方主光 + 正前方补光，高光偏左上；高光用近白色而非主题色，模拟玻璃反射。
  vec3 lightDir = normalize(vec3(-0.54, 0.62, 0.56));
  vec3 halfVec = normalize(lightDir + vec3(0.0, 0.0, 1.0));
  float diffuse = max(dot(n, lightDir), 0.0);
  float spec = pow(max(dot(n, halfVec), 0.0), 44.0);
  float fresnel = pow(1.0 - z, 2.6);

  vec3 col = vColor * (0.24 + 0.92 * diffuse + 0.40 * fresnel);
  col += vec3(1.0, 0.97, 0.91) * spec * 1.45;

  // 边缘 1–2px 抗锯齿；球内不透明，因此保留 NormalBlending 遮住后面的粒子。
  float alpha = (1.0 - smoothstep(0.93, 1.0, sqrt(r2))) * vReveal;

  gl_FragColor = vec4(col * vBrightness, alpha);
}
`;

export const ORNAMENT_HALO_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColor;
varying float vBrightness;
varying float vReveal;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(uv, uv);
  if (r2 > 1.0) discard;

  float r = sqrt(r2);
  float glow = exp(-r2 * 5.2) * 0.55 + exp(-r2 * 15.0) * 0.32;
  float edge = 1.0 - smoothstep(0.52, 1.0, r);

  // 加法混合：alpha 保持 1，光晕亮度烘焙在颜色里。
  gl_FragColor = vec4(vColor * vBrightness * glow * edge, vReveal);
}
`;
