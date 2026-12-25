/**
 * 地面雾光（scene/Ground.js）
 * ---------------------------------------------------------------------------
 * 契约接口：createGround() -> { mesh, update(time, camera, palette), dispose() }
 *
 * · 几何体：CircleGeometry(CONFIG.ground.radius, 96)，绕 X 轴旋转 -90° 平放，
 *   位于 y = CONFIG.ground.y（默认 0.012），覆盖树底周围 15 个世界单位。
 * · 渲染：AdditiveBlending / transparent / depthTest:true / depthWrite:false /
 *   renderOrder -10（在天空之后、树与雪之前；且平放在树底下方，不会遮挡任何
 *   树体 / 雪 / 星；depthTest 让它在枝干后面自然被遮挡）。
 * · update 每帧：uTime + palette（groundWarm / groundCool）；缺 key 时保留上次值。
 *
 * 依赖的 palette key：groundWarm / groundCool
 * CONFIG.ground 的 radius / y / intensity / glintDensity 在创建时写入。
 */

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { THEMES, DEFAULT_THEME } from '../themes.js';
import { GROUND_VERTEX_SHADER, GROUND_FRAGMENT_SHADER } from '../shaders/ground.js';

const FALLBACK = (THEMES && THEMES[DEFAULT_THEME] && THEMES[DEFAULT_THEME].colors) || {};

function applyColor(uniform, value) {
  if (value === undefined || value === null) return;
  if (value.isColor === true) uniform.value.copy(value);
  else uniform.value.set(value);
}

export function createGround() {
  const groundCfg = CONFIG.ground || {};
  const radius = groundCfg.radius ?? 15.0;

  const uniforms = {
    uTime: { value: 0 },
    uRadius: { value: radius },
    uIntensity: { value: groundCfg.intensity ?? 0.7 },
    uGlintDensity: { value: groundCfg.glintDensity ?? 0.55 },
    uGroundWarm: { value: new THREE.Color(FALLBACK.groundWarm ?? '#c28a46') },
    uGroundCool: { value: new THREE.Color(FALLBACK.groundCool ?? '#1e3b73') },
  };

  const geometry = new THREE.CircleGeometry(radius, 96, 0, Math.PI * 2);
  const material = new THREE.ShaderMaterial({
    name: 'GroundMaterial',
    uniforms,
    vertexShader: GROUND_VERTEX_SHADER,
    fragmentShader: GROUND_FRAGMENT_SHADER,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthWrite: false,
    side: THREE.FrontSide,
    toneMapped: false,
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'GroundGlow';
  mesh.frustumCulled = true;
  mesh.renderOrder = -10; // 透明队列中靠前：先铺雾光，再画树 / 雪；星在最后
  mesh.position.set(0, groundCfg.y ?? 0.012, 0);
  mesh.rotation.x = -Math.PI / 2;

  /**
   * @param {number} time 秒
   * @param {THREE.PerspectiveCamera} camera
   * @param {Record<string, THREE.Color>} [palette] { groundWarm, groundCool }
   */
  function update(time, camera, palette) {
    uniforms.uTime.value = Number.isFinite(time) ? time : 0;

    if (palette) {
      applyColor(uniforms.uGroundWarm, palette.groundWarm);
      applyColor(uniforms.uGroundCool, palette.groundCool);
    }
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { mesh, update, dispose, material, uniforms };
}
