/**
 * 全屏深夜空背景（scene/Sky.js）
 * ---------------------------------------------------------------------------
 * 契约接口：createSky() -> { mesh, update(time, camera, palette), dispose() }
 *
 * · 几何体：PlaneGeometry(2, 2)，顶点着色器直接输出 clip space，
 *   不随相机旋转 / 缩放 / 移动；frustumCulled = false；renderOrder = -1000
 *   （最底层，先画天空，其余物体叠在上面）。
 * · depthTest:false / depthWrite:false：天空不参与深度，永远铺满整个 canvas。
 * · 不透明（alpha 1）：不依赖场景 clearColor，天空本身就是背景。
 * · update 每帧：uTime、uAspect（来自 camera.aspect，竖屏 / 横屏都无拉伸）以及
 *   palette 的 7 个天空色。palette 缺 key 时保留上一次的值，不会崩溃。
 *
 * 依赖的 palette key：skyTop / skyMid / skyBottom / skyGlow / skyWarm / auroraA / auroraB
 * CONFIG.sky 的 starDensity / starTwinkle / auroraStrength / glowStrength / vignette
 * 在创建时写入 uniform（静态参数）。
 */

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { THEMES, DEFAULT_THEME } from '../themes.js';
import { SKY_VERTEX_SHADER, SKY_FRAGMENT_SHADER } from '../shaders/sky.js';

const FALLBACK = (THEMES && THEMES[DEFAULT_THEME] && THEMES[DEFAULT_THEME].colors) || {};

function applyColor(uniform, value) {
  if (value === undefined || value === null) return;
  if (value.isColor === true) uniform.value.copy(value);
  else uniform.value.set(value);
}

export function createSky() {
  const skyCfg = CONFIG.sky || {};

  const uniforms = {
    uTime: { value: 0 },
    uAspect: { value: 16 / 9 },
    uStarDensity: { value: skyCfg.starDensity ?? 1.0 },
    uStarTwinkle: { value: skyCfg.starTwinkle ?? 1.0 },
    uAuroraStrength: { value: skyCfg.auroraStrength ?? 0.7 },
    uGlowStrength: { value: skyCfg.glowStrength ?? 1.0 },
    uVignette: { value: skyCfg.vignette ?? 0.85 },
    uSkyTop: { value: new THREE.Color(FALLBACK.skyTop ?? '#02040c') },
    uSkyMid: { value: new THREE.Color(FALLBACK.skyMid ?? '#071228') },
    uSkyBottom: { value: new THREE.Color(FALLBACK.skyBottom ?? '#02050e') },
    uSkyGlow: { value: new THREE.Color(FALLBACK.skyGlow ?? '#254d9a') },
    uSkyWarm: { value: new THREE.Color(FALLBACK.skyWarm ?? '#b47232') },
    uAuroraA: { value: new THREE.Color(FALLBACK.auroraA ?? '#245e94') },
    uAuroraB: { value: new THREE.Color(FALLBACK.auroraB ?? '#5b3c8f') },
  };

  const geometry = new THREE.PlaneGeometry(2, 2, 1, 1);
  const material = new THREE.ShaderMaterial({
    name: 'SkyMaterial',
    uniforms,
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    transparent: false,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'NightSky';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000; // 最底层
  mesh.matrixAutoUpdate = false; // 顶点直接进 clip space，模型矩阵不参与
  mesh.position.set(0, 0, 0);

  /**
   * @param {number} time 秒
   * @param {THREE.PerspectiveCamera} camera
   * @param {Record<string, THREE.Color>} [palette]
   */
  function update(time, camera, palette) {
    uniforms.uTime.value = Number.isFinite(time) ? time : 0;

    // 用相机宽高比修正星点 / 极光 / 辉光，保证 390×844 与 1440×900 都不拉伸。
    if (camera && Number.isFinite(camera.aspect) && camera.aspect > 0) {
      uniforms.uAspect.value = camera.aspect;
    } else if (typeof window !== 'undefined' && window.innerHeight > 0) {
      uniforms.uAspect.value = window.innerWidth / window.innerHeight;
    }

    if (palette) {
      applyColor(uniforms.uSkyTop, palette.skyTop);
      applyColor(uniforms.uSkyMid, palette.skyMid);
      applyColor(uniforms.uSkyBottom, palette.skyBottom);
      applyColor(uniforms.uSkyGlow, palette.skyGlow);
      applyColor(uniforms.uSkyWarm, palette.skyWarm);
      applyColor(uniforms.uAuroraA, palette.auroraA);
      applyColor(uniforms.uAuroraB, palette.auroraB);
    }
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { mesh, update, dispose, material, uniforms };
}
