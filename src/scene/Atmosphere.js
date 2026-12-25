/**
 * Atmosphere — 雪花与暖色浮尘
 * ---------------------------------------------------------------------------
 * 一个很小的 Points 系统（默认 1200 片），全部运动在顶点着色器内完成：
 *   · 各自速度循环下落、正弦飘摆
 *   · 靠近树体中轴的粒子渐变为暖金色，远处保持冰蓝/月白
 *   · 少量大尺寸柔焦雪花，透明度更低
 * 它不属于“树体粒子计数”，但受画质档位与飘雪开关控制。
 */

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { mulberry32, clamp, lerp } from '../utils/random.js';
import { SNOW_VERTEX_SHADER, SNOW_FRAGMENT_SHADER } from '../shaders/snow.js';

export class Atmosphere {
  /**
   * @param {object} options
   * @param {'high'|'medium'|'low'} [options.tier]
   * @param {object} [options.palette]
   * @param {boolean} [options.enabled]
   */
  constructor({ tier = 'high', palette, enabled = true } = {}) {
    this.tier = CONFIG.quality[tier] ? tier : 'high';
    this.group = new THREE.Group();
    this.group.name = 'SnowAtmosphere';

    this.count = CONFIG.quality[this.tier].snow;
    this._shared = {
      uTime: { value: 0 },
      uPixelScale: { value: 1200 },
      uTwinkle: { value: CONFIG.twinkle.strengthDefault * CONFIG.twinkle.strengthMax },
      uDepthRange: { value: new THREE.Vector2(20, 44) },
    };

    this._snowColor = new THREE.Color('#ffffff');
    this._dustColor = new THREE.Color('#ffd9a1');

    this.material = new THREE.ShaderMaterial({
      name: 'SnowMaterial',
      uniforms: {
        uTime: this._shared.uTime,
        uPixelScale: this._shared.uPixelScale,
        uTwinkle: this._shared.uTwinkle,
        uDepthRange: this._shared.uDepthRange,
        uSnowColor: { value: this._snowColor },
        uDustColor: { value: this._dustColor },
        uWrapHeight: { value: CONFIG.snow.area.yMax - CONFIG.snow.area.yMin },
        uYMin: { value: CONFIG.snow.area.yMin },
        uWarmRadius: { value: CONFIG.snow.warmRadius },
        uWarmMix: { value: CONFIG.snow.warmMix },
        uOpacity: { value: CONFIG.snow.opacity },
        uGain: { value: CONFIG.snow.gain },
      },
      vertexShader: SNOW_VERTEX_SHADER,
      fragmentShader: SNOW_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    this.points = new THREE.Points(this._buildGeometry(), this.material);
    this.points.name = 'SnowPoints';
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    this.group.add(this.points);

    this.setPalette(palette);
    this.setEnabled(enabled);
  }

  _buildGeometry() {
    const S = CONFIG.snow;
    const { area } = S;
    const wrapHeight = area.yMax - area.yMin;
    const count = this.count;
    const rng = mulberry32((CONFIG.seed ^ 0x5f10a7) >>> 0);

    const positions = new Float32Array(count * 3); // (x, ySeed, z)
    const motions = new Float32Array(count * 3);   // (fallSpeed, swayAmp, swaySpeed)
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const twinkles = new Float32Array(count);
    const kinds = new Float32Array(count);

    for (let i = 0; i < count; i += 1) {
      // 水平方向稍微偏向中间，让树附近更“有雪”，同时保留远处稀疏的雪片。
      const xBias = rng() < 0.62 ? rng() : (rng() * 2 - 1);
      const x = xBias * area.x;
      const z = lerp(area.zMin, area.zMax, Math.pow(rng(), 0.9));

      positions[i * 3] = x;
      positions[i * 3 + 1] = rng() * wrapHeight;
      positions[i * 3 + 2] = z;

      motions[i * 3] = lerp(S.fallSpeed[0], S.fallSpeed[1], Math.pow(rng(), 1.25));
      motions[i * 3 + 1] = lerp(S.swayAmp[0], S.swayAmp[1], rng());
      motions[i * 3 + 2] = lerp(S.swaySpeed[0], S.swaySpeed[1], rng());

      const isBokeh = rng() < S.bokehChance;
      sizes[i] = isBokeh
        ? lerp(S.bokehSize[0], S.bokehSize[1], Math.pow(rng(), 1.2))
        : lerp(S.size[0], S.size[1], Math.pow(rng(), 1.7));

      phases[i] = rng() * Math.PI * 2;
      twinkles[i] = lerp(S.twinkleSpeed[0], S.twinkleSpeed[1], rng());
      kinds[i] = rng();
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3)); // 占位，shader 不直接使用
    geometry.setAttribute('aBase', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aMotion', new THREE.BufferAttribute(motions, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aTwinkle', new THREE.BufferAttribute(twinkles, 1));
    geometry.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(0, wrapHeight * 0.5 + area.yMin, (area.zMin + area.zMax) * 0.5),
      Math.max(area.x, wrapHeight) * 1.2,
    );
    return geometry;
  }

  setPalette(palette) {
    if (!palette) return;
    if (palette.snow) this._snowColor.copy(palette.snow);
    if (palette.dust) this._dustColor.copy(palette.dust);
  }

  setTwinkle(strength) {
    this._shared.uTwinkle.value = clamp(strength, 0, 3);
  }

  setViewUniforms({ pixelScale, depthNear, depthFar }) {
    this._shared.uPixelScale.value = pixelScale;
    this._shared.uDepthRange.value.set(depthNear, depthFar);
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.group.visible = this.enabled;
    this.points.visible = this.enabled;
  }

  update(time) {
    this._shared.uTime.value = time;
  }

  dispose() {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
