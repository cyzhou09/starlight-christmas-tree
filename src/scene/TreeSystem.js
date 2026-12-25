/**
 * TreeSystem — 树的全部粒子（树体光尘、流光花环、装饰球）
 * ---------------------------------------------------------------------------
 * 生成思路（详见 README「核心实现思路」）：
 *   1. 骨架：7 层枝层，每层有 9–24 根枝臂，从树心上方斜向下垂到层底，
 *      末端长度/角度/下垂量随机 → 形成裙摆式、参差的枝层轮廓；
 *   2. 树体粒子：
 *        · 枝层粒子：沿枝臂 + 云状散布（角向/径向/垂直），枝梢更密更亮，
 *          少量粒子向外探出成“松针”，11% 暗色体积雾填充内部制造纵深；
 *        · 每个粒子有独立色槽、尺寸、亮度、闪烁相位/频率/幅度，少量四角星芒；
 *   3. 花环：一条 5.25 圈的螺旋流光（2 股拧在一起）+ 每层枝梢的亮珠；
 *   4. 装饰球：按层环状分布、随机偏移，光泽球体 + 加法光晕两层。
 *
 * 所有几何体只用 CPU 生成一次（密度变化时重建）；材质常驻，
 * 因此主题切换只需要改 uniform 色板，不需要重建任何 buffer。
 */

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import {
  TAU, mulberry32, gaussian, clamp, lerp, smoothstep,
  pickWeighted, distribute,
} from '../utils/random.js';
import { TREE_VERTEX_SHADER, TREE_FRAGMENT_SHADER } from '../shaders/tree.js';
import {
  ORNAMENT_VERTEX_SHADER,
  ORNAMENT_CORE_FRAGMENT_SHADER,
  ORNAMENT_HALO_FRAGMENT_SHADER,
} from '../shaders/ornament.js';

const FOLIAGE_SLOTS = 8;
const GARLAND_SLOTS = 4;
const ORNAMENT_SLOTS = 5;
const ORNAMENT_CORE_ORDER = 5;
const ORNAMENT_HALO_ORDER = 4;

/** 枝臂参数方程：t=0 在树心上方，t=1 在枝梢；返回局部坐标（未加 baseY）。 */
function armPoint(arm, t) {
  const tc = clamp(t, 0, 1);
  const radialT = Math.pow(tc, 0.9);
  const verticalT = Math.pow(tc, 0.92);
  return {
    r: arm.rIn + (arm.rOut - arm.rIn) * radialT,
    y: arm.yIn + (arm.yTip - arm.yIn) * verticalT + Math.sin(Math.PI * tc) * arm.lift,
    theta: arm.theta + arm.curve * tc,
  };
}

const clampGauss = (value, limit = 2.35) => clamp(value, -limit, limit);

export class TreeSystem {
  /**
   * @param {object} options
   * @param {object} options.palette  主题当前插值色板（含 foliage/garland/ornaments 数组）
   * @param {'high'|'medium'|'low'} [options.tier]
   * @param {number} [options.density]
   */
  constructor({ palette, tier = 'high', density = 1 } = {}) {
    this.palette = palette;
    this.tier = CONFIG.quality[tier] ? tier : 'high';
    this.density = clamp(density, CONFIG.density.min, CONFIG.density.max);
    this.adaptiveFraction = 1;

    this.group = new THREE.Group();
    this.group.name = 'StarlightTree';
    // 树根固定在 baseY；树体几何使用 0..height 的局部坐标，自动旋转只绕自身 Y 轴。
    this.group.position.y = CONFIG.tree.baseY;

    this.counts = {
      foliage: 0, garland: 0, ornaments: 0, spiral: 0, beads: 0,
      total: 0,
    };
    this.gatherProgress = 0;

    this._buildSkeleton();
    this._createMaterials();
    this._createMeshes();
    this.rebuild();
    this.setPalette(palette);
  }

  get particleCount() {
    return this.counts.foliage + this.counts.garland + this.counts.ornaments;
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 1. 骨架：层 + 枝臂。使用固定种子，密度变化时骨架保持不变。
   * ───────────────────────────────────────────────────────────────────── */
  _buildSkeleton() {
    const t = CONFIG.tree;
    const rng = mulberry32((CONFIG.seed ^ 0x9e3779b9) >>> 0);
    const height = t.height;
    // y1(top tier) = height → step = height / (tiers - 1 + tierOverlap)
    const step = height / (t.tiers - 1 + t.tierOverlap);
    const tiers = [];

    for (let i = 0; i < t.tiers; i += 1) {
      const y0 = i * step;
      const y1 = y0 + t.tierOverlap * step;
      const R = t.baseRadius * Math.pow(Math.max(0, 1 - y0 / height), t.radiusPower);
      const count = Math.max(3, Math.round(lerp(t.branchCountBase, t.branchCountTop, i / Math.max(1, t.tiers - 1))));
      const gap = TAU / count;
      const arms = [];

      for (let j = 0; j < count; j += 1) {
        const theta = j * gap + i * t.tierPhase + (rng() - 0.5) * gap * 0.16;
        arms.push({
          theta,
          rIn: t.innerRadius + rng() * 0.1,
          rOut: R * lerp(t.tipRadiusMin, t.tipRadiusMax, rng()),
          yIn: y1 + (rng() - 0.5) * 0.12,
          yTip: y0 - t.branchDroop * (0.25 + rng() * 0.75),
          lift: 0.035 + rng() * 0.055,
          curve: (rng() - 0.5) * 0.14,
          branchIndex: j,
        });
      }

      tiers.push({ index: i, y0, y1, R, count, gap, arms });
    }

    this.tiers = tiers;
    this.armCount = tiers.reduce((sum, tier) => sum + tier.arms.length, 0);
    this.height = height;
    this.step = step;
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 2. 材质。树体/花环共用一套树体 shader；装饰球用 core + halo 两层。
   * ───────────────────────────────────────────────────────────────────── */
  _createMaterials() {
    this._shared = {
      uTime: { value: 0 },
      uPixelScale: { value: 1200 },
      uSizeScale: { value: CONFIG.particles.sizeAttenuation },
      uTwinkle: { value: CONFIG.twinkle.strengthDefault * CONFIG.twinkle.strengthMax },
      uDepthRange: { value: new THREE.Vector2(20, 44) },
      uGatherProgress: { value: 0 },
      uTreeHeight: { value: this.height },
    };

    // 注意：TREE_VERTEX_SHADER 里声明的是 uPalette[8]，所以树体与花环的
    // uniform 数组都必须严格提供 8 个 Color（花环只用前 4 个，其余用白色占位）。
    // Three 的 uniform 上传会按 activeInfo.size=8 遍历数组，长度不足会直接报错。
    this._foliagePalette = Array.from({ length: FOLIAGE_SLOTS }, () => new THREE.Color(1, 1, 1));
    this._garlandPalette = Array.from({ length: FOLIAGE_SLOTS }, () => new THREE.Color(1, 1, 1));
    this._ornamentPalette = Array.from({ length: ORNAMENT_SLOTS }, () => new THREE.Color(1, 1, 1));

    const shared = this._shared;

    const makeTreeMaterial = (flowStrength, palette, gain) => new THREE.ShaderMaterial({
      name: flowStrength > 0 ? 'GarlandMaterial' : 'FoliageMaterial',
      uniforms: {
        uTime: shared.uTime,
        uPixelScale: shared.uPixelScale,
        uSizeScale: shared.uSizeScale,
        uTwinkle: shared.uTwinkle,
        uGain: { value: gain },
        uDepthRange: shared.uDepthRange,
        uGatherProgress: shared.uGatherProgress,
        uTreeHeight: shared.uTreeHeight,
        uFlowStrength: { value: flowStrength },
        uFlowSpeed: { value: CONFIG.garland.flowSpeed },
        uFlowWaves: { value: CONFIG.garland.flowWaves },
        uPalette: { value: palette },
      },
      vertexShader: TREE_VERTEX_SHADER,
      fragmentShader: TREE_FRAGMENT_SHADER,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    this.foliageMaterial = makeTreeMaterial(0.0, this._foliagePalette, CONFIG.particles.brightness.gain);
    // 0.82：流光波谷不会完全熄灭，波峰只比平均亮约 60%，看起来像光在花环里游走。
    this.garlandMaterial = makeTreeMaterial(0.82, this._garlandPalette, CONFIG.garland.gain);

    const ornamentBase = {
      uTime: shared.uTime,
      uPixelScale: shared.uPixelScale,
      uTwinkle: shared.uTwinkle,
      uDepthRange: shared.uDepthRange,
      uGatherProgress: shared.uGatherProgress,
      uGain: { value: CONFIG.ornaments.gain },
      uPalette: { value: this._ornamentPalette },
    };

    this.ornamentCoreMaterial = new THREE.ShaderMaterial({
      name: 'OrnamentCoreMaterial',
      uniforms: {
        ...ornamentBase,
        uHaloScale: { value: 1.0 },
        uHaloIntensity: { value: 1.0 },
      },
      vertexShader: ORNAMENT_VERTEX_SHADER,
      fragmentShader: ORNAMENT_CORE_FRAGMENT_SHADER,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      toneMapped: false,
    });

    this.ornamentHaloMaterial = new THREE.ShaderMaterial({
      name: 'OrnamentHaloMaterial',
      uniforms: {
        ...ornamentBase,
        uHaloScale: { value: CONFIG.ornaments.haloScale },
        uHaloIntensity: { value: CONFIG.ornaments.haloIntensity },
      },
      vertexShader: ORNAMENT_VERTEX_SHADER,
      fragmentShader: ORNAMENT_HALO_FRAGMENT_SHADER,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
  }

  _createMeshes() {
    this.foliagePoints = new THREE.Points(new THREE.BufferGeometry(), this.foliageMaterial);
    this.foliagePoints.name = 'FoliagePoints';
    this.foliagePoints.frustumCulled = false;
    this.foliagePoints.renderOrder = 2;

    this.garlandPoints = new THREE.Points(new THREE.BufferGeometry(), this.garlandMaterial);
    this.garlandPoints.name = 'GarlandPoints';
    this.garlandPoints.frustumCulled = false;
    this.garlandPoints.renderOrder = 3;

    // 装饰球的球体与光晕共享同一份属性 buffer。
    this.ornamentHaloPoints = new THREE.Points(new THREE.BufferGeometry(), this.ornamentHaloMaterial);
    this.ornamentHaloPoints.name = 'OrnamentHalos';
    this.ornamentHaloPoints.frustumCulled = false;
    this.ornamentHaloPoints.renderOrder = ORNAMENT_HALO_ORDER;

    this.ornamentCorePoints = new THREE.Points(this.ornamentHaloPoints.geometry, this.ornamentCoreMaterial);
    this.ornamentCorePoints.name = 'OrnamentCores';
    this.ornamentCorePoints.frustumCulled = false;
    this.ornamentCorePoints.renderOrder = ORNAMENT_CORE_ORDER;

    this.group.add(
      this.ornamentHaloPoints,
      this.ornamentCorePoints,
      this.foliagePoints,
      this.garlandPoints,
    );
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 3. 重建（密度/画质变化时调用）
   * ───────────────────────────────────────────────────────────────────── */
  rebuild() {
    const preset = CONFIG.quality[this.tier] || CONFIG.quality.high;
    const density = clamp(this.density, CONFIG.density.min, CONFIG.density.max);

    const foliageCount = Math.max(600, Math.round(preset.foliage * density));
    const garlandCount = Math.max(120, Math.round(preset.garland * density));
    const ornamentCount = Math.max(6, Math.round(preset.ornaments * density));

    const foliage = this._buildFoliageGeometry(foliageCount);
    this._swapGeometry([this.foliagePoints], foliage);

    const garland = this._buildGarlandGeometry(garlandCount);
    this._swapGeometry([this.garlandPoints], garland.geometry);

    const ornaments = this._buildOrnamentGeometry(ornamentCount);
    this._swapGeometry([this.ornamentHaloPoints, this.ornamentCorePoints], ornaments);

    this.counts = {
      foliage: foliageCount,
      garland: garlandCount,
      ornaments: ornamentCount,
      spiral: garland.spiralCount,
      beads: garland.beadCount,
      total: foliageCount + garlandCount + ornamentCount,
    };

    this._applyDrawRange();
    return this.counts;
  }

  _swapGeometry(meshes, geometry) {
    const old = meshes[0]?.geometry;
    for (const mesh of meshes) mesh.geometry = geometry;
    if (old && old !== geometry) old.dispose();
  }

  _applyDrawRange() {
    const f = this.adaptiveFraction;
    this.foliagePoints.geometry.setDrawRange(0, Math.max(0, Math.floor(this.counts.foliage * f)));
    this.garlandPoints.geometry.setDrawRange(0, Math.max(0, Math.floor(this.counts.garland * f)));
    // 装饰球数量很少，是画面的“珠宝”，自适应时保留全部。
    this.ornamentCorePoints.geometry.setDrawRange(0, this.counts.ornaments);
  }

  /** 自动性能守护等级 3：减少树体与花环绘制数量（不重建 buffer）。 */
  setAdaptiveFraction(fraction) {
    this.adaptiveFraction = clamp(fraction, 0.3, 1);
    if (this.counts.foliage > 0) this._applyDrawRange();
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 4. 树体光尘
   * ───────────────────────────────────────────────────────────────────── */
  _newFoliageArrays(count) {
    return {
      positions: new Float32Array(count * 3),
      seeds: new Float32Array(count * 3),
      gatherDelays: new Float32Array(count),
      gatherPhases: new Float32Array(count),
      gatherArcs: new Float32Array(count),
      slots: new Float32Array(count),
      sizes: new Float32Array(count),
      brightness: new Float32Array(count),
      phases: new Float32Array(count),
      speeds: new Float32Array(count),
      twinkles: new Float32Array(count),
      flares: new Float32Array(count),
      flows: new Float32Array(count),
      tints: new Float32Array(count * 3),
    };
  }

  _buildFoliageGeometry(count) {
    const T = CONFIG.tree;
    const P = CONFIG.particles;
    const rng = mulberry32((CONFIG.seed ^ 0x51f15e) >>> 0);
    const A = this._newFoliageArrays(count);

    const fillCount = Math.round(count * T.fillFraction);
    const branchCount = count - fillCount;
    const tierWeights = this.tiers.map((tier) => tier.count * Math.pow(Math.max(tier.R, 0.2), T.branchWeightPower));
    const tierBranchCounts = distribute(branchCount, tierWeights);

    const fillWeights = this.tiers.map((tier) => Math.pow(Math.max(tier.R, 0.25), 1.35));
    const tierFillCounts = distribute(fillCount, fillWeights);

    let w = 0;

    const write = (index, x, y, z, slot, size, bright, phase, speed, twinkle, flare, flow, tr, tg, tb) => {
      A.positions[index * 3] = x;
      A.positions[index * 3 + 1] = y;
      A.positions[index * 3 + 2] = z;

      // 每颗树体光尘先散落在树形外围的夜空中，再沿有阻尼的螺旋弧线
      // 回到枝层。低处、靠外的粒子延迟更短，形成由下而上、由外而内的生长顺序。
      const normalizedY = clamp(y / this.height, 0, 1);
      const expectedRadius = Math.max(
        0.55,
        CONFIG.tree.baseRadius * Math.pow(Math.max(0.04, 1 - normalizedY), CONFIG.tree.radiusPower),
      );
      const outerness = clamp(Math.hypot(x, z) / expectedRadius, 0, 1);
      const seedAngle = rng() * TAU;
      const seedRadius = Math.max(5.8, Math.hypot(x, z) + lerp(2.8, 9.6, rng()));
      A.seeds[index * 3] = Math.cos(seedAngle) * seedRadius;
      A.seeds[index * 3 + 1] = clamp(y + gaussian(rng) * 3.2, -2.5, this.height + 5.0);
      A.seeds[index * 3 + 2] = Math.sin(seedAngle) * seedRadius;
      A.gatherDelays[index] = clamp(0.02 + normalizedY * 0.40 + (1 - outerness) * 0.20 + rng() * 0.20, 0, 0.84);
      A.gatherPhases[index] = rng() * TAU;
      A.gatherArcs[index] = lerp(1.3, 3.9, rng());
      A.slots[index] = slot;
      A.sizes[index] = size;
      A.brightness[index] = bright;
      A.phases[index] = phase;
      A.speeds[index] = speed;
      A.twinkles[index] = twinkle;
      A.flares[index] = flare;
      A.flows[index] = flow;
      A.tints[index * 3] = tr;
      A.tints[index * 3 + 1] = tg;
      A.tints[index * 3 + 2] = tb;
    };

    const tintJitter = P.tintJitter;
    const randomTint = () => 1 + (rng() - 0.5) * 2 * tintJitter;

    // ── 4.1 内部体积雾：暗铜/深蓝/深绿（slot 6），低亮度、小尺寸，填充树心与枝层背面 ──
    for (let ti = 0; ti < this.tiers.length; ti += 1) {
      const tier = this.tiers[ti];
      const n = tierFillCounts[ti];
      for (let k = 0; k < n; k += 1) {
        const f = Math.pow(rng(), 0.85);
        const y = lerp(tier.y0, tier.y1, f);
        // 外轮廓随高度收窄，内部雾不会戳出树形之外
        const bound = Math.max(0.08, tier.R * (1 - 0.55 * f) * 0.9);
        const r = bound * (0.04 + 0.96 * Math.pow(rng(), 0.62));
        const theta = rng() * TAU;

        const size = lerp(P.size.fillMin, P.size.fillMax, Math.pow(rng(), 1.4));
        const brightness = lerp(P.brightness.fillMin, P.brightness.fillMax, Math.pow(rng(), 1.2));
        const phase = rng() * TAU;
        const speed = lerp(0.32, 1.05, rng());
        const twinkle = lerp(0.12, 0.48, rng());
        const tr = 0.8 + rng() * 0.22;
        const tg = 0.8 + rng() * 0.22;
        const tb = 0.8 + rng() * 0.22;

        write(w, Math.cos(theta) * r, y, Math.sin(theta) * r, 6, size, brightness, phase, speed, twinkle, 0, 0, tr, tg, tb);
        w += 1;
      }
    }

    // ── 4.2 枝层粒子：沿枝臂螺旋/云状散布，枝梢更密、更亮，少量松针与星芒 ──
    for (let ti = 0; ti < this.tiers.length; ti += 1) {
      const tier = this.tiers[ti];
      const armCounts = distribute(tierBranchCounts[ti], tier.arms.map(() => 1));

      for (let ai = 0; ai < tier.arms.length; ai += 1) {
        const arm = tier.arms[ai];
        const n = armCounts[ai];

        for (let k = 0; k < n; k += 1) {
          // 沿枝臂位置：多数偏向枝梢；额外有一部分聚在枝梢末端，强调枝层外轮廓。
          let s;
          if (rng() < T.tipClusterChance) {
            s = lerp(T.tipClusterStart, 1.0, Math.pow(rng(), 0.65));
          } else {
            s = Math.pow(rng(), T.tipBias);
          }

          const p = armPoint(arm, s);
          const gapScale = tier.gap * (1 - 0.22 * s);
          let r = p.r + clampGauss(gaussian(rng)) * T.radialSpread * (0.78 + 0.35 * (1 - s));
          let theta = arm.theta + arm.curve * s + clampGauss(gaussian(rng)) * T.angularSpread * gapScale;
          let y = p.y + clampGauss(gaussian(rng)) * T.verticalSpread * (0.82 + 0.25 * (1 - s));

          // 松针：少数粒子向外/向下探出，打破光滑的圆锥边缘，让枝梢参差而蓬松。
          let isWisp = false;
          if (rng() < T.wispChance) {
            isWisp = true;
            const len = lerp(T.wispLength[0], T.wispLength[1], Math.pow(rng(), 1.1));
            r += len * (0.55 + 0.45 * rng());
            y -= len * (0.25 + 0.45 * rng());
            theta += (rng() - 0.5) * 0.06;
          }

          r = Math.max(0.035, r);
          const x = Math.cos(theta) * r;
          const z = Math.sin(theta) * r;

          // 枝梢权重：用于尺寸/亮度/星芒概率的渐变
          const tipness = smoothstep((s - 0.78) / 0.22);

          // 色槽：以主题主色为主，少量点缀色（slot 7）
          let slot;
          if (rng() < T.accentChance) slot = 7;
          else slot = pickWeighted(P.branchSlotWeights, rng);

          const flareProbability = lerp(T.flareChance, T.tipFlareChance, tipness) * (isWisp ? 1.12 : 1.0);
          const isFlare = rng() < flareProbability;

          let size;
          let brightness;
          let twinkle;
          let speed;

          if (isFlare) {
            size = lerp(P.size.flareMin, P.size.flareMax, Math.pow(rng(), 1.15));
            brightness = lerp(P.brightness.flareMin, P.brightness.flareMax, Math.pow(rng(), 0.82));
            twinkle = lerp(0.68, 1.0, rng());
            speed = lerp(P.twinkle.speedMin, P.twinkle.speedMax, rng()) * P.twinkle.flareSpeedBoost;
          } else {
            size = lerp(P.size.min, P.size.max, Math.pow(rng(), P.size.bias))
              * lerp(1.0, P.size.tipScale, tipness)
              * (isWisp ? 1.08 : 1.0);
            brightness = lerp(P.brightness.min, P.brightness.max, Math.pow(rng(), 0.85))
              * lerp(1.0, P.brightness.tipScale, tipness);
            twinkle = lerp(P.twinkle.amplitudeMin, P.twinkle.amplitudeMax, Math.pow(rng(), 1.5));
            speed = lerp(P.twinkle.speedMin, P.twinkle.speedMax, Math.pow(rng(), 1.3));
          }

          const phase = rng() * TAU;
          write(
            w, x, y, z, slot, size, brightness, phase, speed, twinkle,
            isFlare ? 1 : 0, 0,
            randomTint(), randomTint(), randomTint(),
          );
          w += 1;
        }
      }
    }

    if (w !== count) {
      console.warn(`[TreeSystem] foliage count mismatch: wrote ${w}, expected ${count}`);
    }

    return this._makeGeometry('foliage', A, count);
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 5. 螺旋流光花环 + 每层枝梢亮珠
   * ───────────────────────────────────────────────────────────────────── */
  _buildGarlandGeometry(total) {
    const T = CONFIG.tree;
    const G = CONFIG.garland;
    const rng = mulberry32((CONFIG.seed ^ 0x0c0ffee) >>> 0);

    const arrays = {
      positions: new Float32Array(total * 3),
      slots: new Float32Array(total),
      sizes: new Float32Array(total),
      brightness: new Float32Array(total),
      phases: new Float32Array(total),
      speeds: new Float32Array(total),
      twinkles: new Float32Array(total),
      flares: new Float32Array(total),
      flows: new Float32Array(total),
      tints: new Float32Array(total * 3),
    };

    const tintJitter = CONFIG.particles.tintJitter * 0.8;
    const randomTint = () => 1 + (rng() - 0.5) * 2 * tintJitter;
    const slotWeights = G.slotWeights || [0.34, 0.32, 0.22, 0.12];

    const write = (index, x, y, z, slot, size, bright, phase, speed, twinkle, flare, flow, tr, tg, tb) => {
      arrays.positions[index * 3] = x;
      arrays.positions[index * 3 + 1] = y;
      arrays.positions[index * 3 + 2] = z;
      arrays.slots[index] = slot;
      arrays.sizes[index] = size;
      arrays.brightness[index] = bright;
      arrays.phases[index] = phase;
      arrays.speeds[index] = speed;
      arrays.twinkles[index] = twinkle;
      arrays.flares[index] = flare;
      arrays.flows[index] = flow;
      arrays.tints[index * 3] = tr;
      arrays.tints[index * 3 + 1] = tg;
      arrays.tints[index * 3 + 2] = tb;
    };

    // 预先构造“枝梢亮珠”：每根枝臂 1 颗，35% 概率再加 1 颗。独立于粒子数量，
    // 这样密度变化时每层轮廓依然有稳定的闪光点。
    const beadRng = mulberry32((CONFIG.seed ^ 0xbada55) >>> 0);
    const allBeads = [];
    for (let ti = 0; ti < this.tiers.length; ti += 1) {
      const tier = this.tiers[ti];
      const flow = this.tiers.length > 1 ? ti / (this.tiers.length - 1) : 0;
      for (const arm of tier.arms) {
        const beads = G.rimBeadsPerArm + (beadRng() < G.rimExtraBeadChance ? 1 : 0);
        for (let k = 0; k < beads; k += 1) {
          const s = k === 0 ? 1.0 : 0.94;
          const p = armPoint(arm, s);
          const theta = p.theta + (k === 0 ? 0 : (beadRng() - 0.5) * 0.05);
          const r = Math.max(0.06, p.r * (0.99 + beadRng() * 0.045));
          const y = p.y + 0.02 + (k === 0 ? 0 : 0.13) + (beadRng() - 0.5) * 0.04;
          allBeads.push({
            x: Math.cos(theta) * r, y, z: Math.sin(theta) * r,
            flow: clamp(flow + (beadRng() - 0.5) * 0.03, 0, 1),
            isRim: true,
          });
        }
      }
    }

    const beadCap = Math.min(allBeads.length, Math.max(24, Math.round(total * 0.42)));
    const beadCount = Math.min(beadCap, total - 2); // 至少给螺旋留 2 颗
    const spiralCount = total - beadCount;

    // 均匀抽样亮珠，保证密度低时亮珠仍覆盖整棵树。
    const beadStep = beadCount > 0 ? allBeads.length / beadCount : 1;
    const selectedBeads = [];
    for (let i = 0; i < beadCount; i += 1) {
      selectedBeads.push(allBeads[Math.min(allBeads.length - 1, Math.floor((i + 0.5) * beadStep))]);
    }

    let w = 0;

    // 亮珠
    for (const bead of selectedBeads) {
      const flare = rng() < G.rimFlareChance;
      const slot = pickWeighted(slotWeights, rng);
      let size;
      let bright;
      let twinkle;
      let speed;

      if (flare) {
        size = lerp(G.flareSize[0], G.flareSize[1], Math.pow(rng(), 1.1));
        bright = lerp(G.brightness[0], G.brightness[1], Math.pow(rng(), 0.7)) * 1.28;
        twinkle = lerp(0.7, 1.0, rng());
        speed = lerp(0.9, 2.6, rng());
      } else {
        size = lerp(G.size[0], G.size[1], Math.pow(rng(), 1.15)) * 1.16;
        bright = lerp(G.brightness[0], G.brightness[1], Math.pow(rng(), 0.75));
        twinkle = lerp(G.twinkle.amplitude[0], G.twinkle.amplitude[1], Math.pow(rng(), 1.1));
        speed = lerp(G.twinkle.speed[0], G.twinkle.speed[1], Math.pow(rng(), 1.0));
      }

      write(
        w, bead.x, bead.y, bead.z, slot, size, bright, rng() * TAU, speed, twinkle,
        flare ? 1 : 0, bead.flow,
        randomTint(), randomTint(), randomTint(),
      );
      w += 1;
    }

    // 螺旋光带：两股细线拧在一起（braid），沿树高 5.25 圈盘旋。
    const startTheta = Math.PI / 2; // 从正对相机的方向起笔
    const braids = Math.max(1, G.spiralBraids || 1);
    const H = T.height;

    for (let i = 0; i < spiralCount; i += 1) {
      const u = (i + rng()) / spiralCount;
      const yNorm = lerp(G.spiralStart, G.spiralEnd, u);
      const thetaBase = startTheta + u * G.spiralTurns * TAU;
      const braid = (i % braids) - (braids - 1) / 2;
      const braidSign = braid === 0 ? 0 : Math.sign(braid);

      const radialBase = T.baseRadius
        * Math.pow(Math.max(0, 1 - yNorm), T.radiusPower)
        * G.spiralRadiusScale;

      // 两股线轻微缠绕；并叠加一点随机抖动，避免看起来像用圆规画出来的线。
      const twist = Math.sin(u * G.spiralTurns * TAU * 1.0 + 0.9);
      const theta = thetaBase
        + braid * G.braidSpread * 0.5
        + twist * 0.11 * braidSign
        + clampGauss(gaussian(rng), 2.0) * 0.03;
      const r = radialBase
        + braid * 0.045
        + clampGauss(gaussian(rng), 2.0) * 0.034
        + (rng() - 0.5) * G.spiralJitter;
      const y = yNorm * H
        + braid * 0.055
        + clampGauss(gaussian(rng), 2.0) * 0.04;

      const flare = rng() < G.flareChance;
      const slot = pickWeighted(slotWeights, rng);
      let size;
      let bright;
      let twinkle;
      let speed;

      if (flare) {
        size = lerp(G.flareSize[0], G.flareSize[1], Math.pow(rng(), 1.1));
        bright = lerp(G.brightness[0], G.brightness[1], Math.pow(rng(), 0.8)) * 1.24;
        twinkle = lerp(0.68, 1.0, rng());
        speed = lerp(0.9, 2.7, rng());
      } else {
        size = lerp(G.size[0], G.size[1], Math.pow(rng(), 1.2));
        bright = lerp(G.brightness[0], G.brightness[1], Math.pow(rng(), 0.82));
        twinkle = lerp(G.twinkle.amplitude[0], G.twinkle.amplitude[1], Math.pow(rng(), 1.1));
        speed = lerp(G.twinkle.speed[0], G.twinkle.speed[1], Math.pow(rng(), 1.0));
      }

      write(
        w, Math.cos(theta) * r, y, Math.sin(theta) * r, slot, size, bright,
        rng() * TAU, speed, twinkle, flare ? 1 : 0, u,
        randomTint(), randomTint(), randomTint(),
      );
      w += 1;
    }

    if (w !== total) {
      console.warn(`[TreeSystem] garland count mismatch: wrote ${w}, expected ${total}`);
    }

    return {
      geometry: this._makeGeometry('garland', arrays, total),
      spiralCount,
      beadCount,
    };
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 6. 装饰球：按层环状分布 + 随机偏移；球体/光晕共用几何体
   * ───────────────────────────────────────────────────────────────────── */
  _buildOrnamentGeometry(count) {
    const T = CONFIG.tree;
    const O = CONFIG.ornaments;
    const rng = mulberry32((CONFIG.seed ^ 0x0a11ce) >>> 0);

    const arrays = {
      positions: new Float32Array(count * 3),
      slots: new Float32Array(count),
      sizes: new Float32Array(count),
      phases: new Float32Array(count),
      speeds: new Float32Array(count),
      tints: new Float32Array(count * 3),
    };

    const tierWeights = this.tiers.map((tier) => Math.pow(Math.max(tier.R, 0.18), O.tierWeightPower));
    const tierCounts = distribute(count, tierWeights);

    let w = 0;
    const tintJitter = CONFIG.particles.tintJitter * 0.8;

    for (let ti = 0; ti < this.tiers.length; ti += 1) {
      const tier = this.tiers[ti];
      const n = tierCounts[ti];
      if (n <= 0) continue;

      // 每层从稍微不同的角度开始，并保证同层球之间有稳定的间距。
      const baseAngle = Math.PI / 2 + ti * 1.73;
      for (let k = 0; k < n; k += 1) {
        const theta = baseAngle + ((k + (rng() - 0.5) * O.angleJitter) * TAU) / n;
        const hNorm = Math.pow(rng(), 0.82); // 0..1，挂在层底以上
        const y = tier.y0 + lerp(O.heightJitter[0], O.heightJitter[1], hNorm);

        // 越往上越向内收，球体嵌在枝层外侧，而不是浮在树外。
        const radialFactor = clamp(
          lerp(O.radiusScale[1], O.radiusScale[0], hNorm * 0.72) - rng() * 0.04,
          0.68,
          1.04,
        );
        const r = tier.R * radialFactor;

        // 顶部枝层半径小，球体按比例缩小，不破坏上尖下宽的轮廓。
        const scale = clamp(tier.R / T.baseRadius, 0.54, 1.0);
        const size = lerp(O.size[0], O.size[1], Math.pow(rng(), O.sizePower)) * scale;
        const slot = pickWeighted(O.slotWeights, rng);

        arrays.positions[w * 3] = Math.cos(theta) * r;
        arrays.positions[w * 3 + 1] = y;
        arrays.positions[w * 3 + 2] = Math.sin(theta) * r;
        arrays.slots[w] = slot;
        arrays.sizes[w] = size;
        arrays.phases[w] = rng() * TAU;
        arrays.speeds[w] = lerp(O.sparkleSpeed[0], O.sparkleSpeed[1], rng());
        arrays.tints[w * 3] = 1 + (rng() - 0.5) * 2 * tintJitter;
        arrays.tints[w * 3 + 1] = 1 + (rng() - 0.5) * 2 * tintJitter;
        arrays.tints[w * 3 + 2] = 1 + (rng() - 0.5) * 2 * tintJitter;
        w += 1;
      }
    }

    if (w !== count) {
      console.warn(`[TreeSystem] ornament count mismatch: wrote ${w}, expected ${count}`);
    }

    return this._makeGeometry('ornament', arrays, count);
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 7. 属性封装
   * ───────────────────────────────────────────────────────────────────── */
  _makeGeometry(kind, A, count) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(A.positions, 3));
    geometry.setAttribute('aSlot', new THREE.BufferAttribute(A.slots, 1));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(A.sizes, 1));
    geometry.setAttribute('aTint', new THREE.BufferAttribute(A.tints, 3));

    if (kind === 'foliage' || kind === 'garland') {
      geometry.setAttribute('aBrightness', new THREE.BufferAttribute(A.brightness, 1));
      geometry.setAttribute('aPhase', new THREE.BufferAttribute(A.phases, 1));
      geometry.setAttribute('aSpeed', new THREE.BufferAttribute(A.speeds, 1));
      geometry.setAttribute('aTwinkle', new THREE.BufferAttribute(A.twinkles, 1));
      geometry.setAttribute('aFlare', new THREE.BufferAttribute(A.flares, 1));
      geometry.setAttribute('aFlow', new THREE.BufferAttribute(A.flows, 1));
      if (kind === 'foliage') {
        geometry.setAttribute('aSeed', new THREE.BufferAttribute(A.seeds, 3));
        geometry.setAttribute('aGatherDelay', new THREE.BufferAttribute(A.gatherDelays, 1));
        geometry.setAttribute('aGatherPhase', new THREE.BufferAttribute(A.gatherPhases, 1));
        geometry.setAttribute('aGatherArc', new THREE.BufferAttribute(A.gatherArcs, 1));
      }
    } else {
      geometry.setAttribute('aPhase', new THREE.BufferAttribute(A.phases, 1));
      geometry.setAttribute('aSpeed', new THREE.BufferAttribute(A.speeds, 1));
    }

    // 树体永远在视野内，关闭视锥裁剪；手动包围球避免某些调试工具报缺失。
    const bounds = new THREE.Sphere(
      new THREE.Vector3(0, this.height * 0.5, 0),
      Math.hypot(CONFIG.tree.baseRadius * 1.4, this.height * 0.55),
    );
    geometry.boundingSphere = bounds;
    geometry.userData.kind = kind;
    geometry.userData.count = count;
    return geometry;
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 8. 每帧/外部控制接口
   * ───────────────────────────────────────────────────────────────────── */
  setPalette(palette) {
    if (!palette) return;
    this.palette = palette;
    const foliage = palette.foliage || [];
    const garland = palette.garland || [];
    const ornaments = palette.ornaments || [];

    for (let i = 0; i < FOLIAGE_SLOTS; i += 1) {
      if (foliage[i]) this._foliagePalette[i].copy(foliage[i]);
    }
    for (let i = 0; i < GARLAND_SLOTS; i += 1) {
      if (garland[i]) this._garlandPalette[i].copy(garland[i]);
    }
    for (let i = 0; i < ORNAMENT_SLOTS; i += 1) {
      if (ornaments[i]) this._ornamentPalette[i].copy(ornaments[i]);
    }
  }

  setTwinkle(strength) {
    this._shared.uTwinkle.value = Math.max(0, strength);
  }

  setGatherProgress(progress) {
    this.gatherProgress = clamp(Number(progress) || 0, 0, 1);
    this._shared.uGatherProgress.value = this.gatherProgress;
  }

  /**
   * 相机/画布变化时更新点精灵的透视比例与纵深衰减区间。
   * @param {{pixelScale:number, depthNear:number, depthFar:number}} view
   */
  setViewUniforms({ pixelScale, depthNear, depthFar }) {
    this._shared.uPixelScale.value = pixelScale;
    this._shared.uDepthRange.value.set(depthNear, depthFar);
  }

  update(time) {
    this._shared.uTime.value = time;
  }

  dispose() {
    const geometries = new Set([
      this.foliagePoints.geometry,
      this.garlandPoints.geometry,
      this.ornamentHaloPoints.geometry,
    ]);
    for (const geometry of geometries) geometry.dispose();
    this.foliageMaterial.dispose();
    this.garlandMaterial.dispose();
    this.ornamentCoreMaterial.dispose();
    this.ornamentHaloMaterial.dispose();
  }
}
