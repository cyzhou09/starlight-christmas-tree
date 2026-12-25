/**
 * 树顶星芒（scene/Star.js）
 * ---------------------------------------------------------------------------
 * 契约接口：createStar() -> { mesh, update(time, camera, palette), dispose() }
 *
 * · 世界位置：x=0, z=0, y = tree.baseY + tree.height + star.offsetY
 * · 平面尺寸：CONFIG.star.planeSize（billboard，始终正对相机）
 * · 渲染：AdditiveBlending / transparent / depthTest:false / depthWrite:false /
 *   renderOrder 100（在树体、雪、地面、天空之上，星芒可以越过枝梢，永远不会被遮住）
 * · 每帧 update：推进时间、上下轻微浮动、billboard、把 palette 颜色 copy 进 uniforms。
 *   palette 里缺 key 时保留上一次的值（初始值取默认主题），不会崩溃。
 *
 * 依赖的 palette key：starCore / starEdge / starRay / starHalo
 */

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { THEMES, DEFAULT_THEME } from '../themes.js';
import { STAR_VERTEX_SHADER, STAR_FRAGMENT_SHADER } from '../shaders/star.js';

const FALLBACK = (THEMES && THEMES[DEFAULT_THEME] && THEMES[DEFAULT_THEME].colors) || {};

/** 把 palette 中的颜色安全地写入 uniform：兼容 THREE.Color / 字符串 / 数字。 */
function applyColor(uniform, value) {
  if (value === undefined || value === null) return;
  if (value.isColor === true) uniform.value.copy(value);
  else uniform.value.set(value);
}

export function createStar() {
  const starCfg = CONFIG.star || {};
  const planeSize = starCfg.planeSize ?? 6.6;

  // 星形在 shader 里占 p ∈ [-1,1] 的中间约 1/4；调色板只在 update 中由 palette 覆盖。
  const uniforms = {
    uTime: { value: 0 },
    uPulseSpeed: { value: starCfg.pulseSpeed ?? 1.35 },
    // 摆动是纯视觉参数（config 中未提供）：±2.6°，约 18 秒一个来回，非常克制。
    uSwayAmp: { value: 0.045 },
    uSwaySpeed: { value: 0.34 },
    uBurst: { value: 0 },
    uVisibility: { value: 0 },
    uStarCore: { value: new THREE.Color(FALLBACK.starCore ?? '#fffdf4') },
    uStarEdge: { value: new THREE.Color(FALLBACK.starEdge ?? '#ffd274') },
    uStarRay: { value: new THREE.Color(FALLBACK.starRay ?? '#ffe4ad') },
    uStarHalo: { value: new THREE.Color(FALLBACK.starHalo ?? '#ffb65c') },
  };

  const geometry = new THREE.PlaneGeometry(planeSize, planeSize, 1, 1);
  const material = new THREE.ShaderMaterial({
    name: 'StarMaterial',
    uniforms,
    vertexShader: STAR_VERTEX_SHADER,
    fragmentShader: STAR_FRAGMENT_SHADER,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false, // 线性 HDR 直接进 composer；色调映射由 OutputPass 负责
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'TreeTopStar';
  mesh.frustumCulled = false;
  mesh.renderOrder = 100; // 透明队列里最后画：不会被雪、树、地面遮挡
  mesh.matrixAutoUpdate = true;

  const baseY = (CONFIG.tree?.baseY ?? 0) + (CONFIG.tree?.height ?? 0) + (starCfg.offsetY ?? 0);
  mesh.position.set(0, baseY, 0);

  const floatAmplitude = starCfg.floatAmplitude ?? 0.05;
  const floatSpeed = starCfg.floatSpeed ?? 0.65;

  /**
   * @param {number} time 秒
   * @param {THREE.PerspectiveCamera} camera
   * @param {Record<string, THREE.Color>} [palette] { starCore, starEdge, starRay, starHalo }
   */
  function update(time, camera, palette, burst = 0, visibility = 1) {
    const t = Number.isFinite(time) ? time : 0;
    uniforms.uTime.value = t;
    uniforms.uBurst.value = Math.max(0, Math.min(1, Number(burst) || 0));
    uniforms.uVisibility.value = Math.max(0, Math.min(1, Number(visibility) || 0));

    // 轻微上下浮动（约 ±0.05 世界单位），不改变 x/z。
    mesh.position.y = baseY + floatAmplitude * Math.sin(t * floatSpeed);

    // billboard：与相机朝向完全一致，星平面永远正对镜头。
    if (camera) mesh.quaternion.copy(camera.quaternion);

    if (palette) {
      applyColor(uniforms.uStarCore, palette.starCore);
      applyColor(uniforms.uStarEdge, palette.starEdge);
      applyColor(uniforms.uStarRay, palette.starRay);
      applyColor(uniforms.uStarHalo, palette.starHalo);
    }
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { mesh, update, dispose, material, uniforms };
}
