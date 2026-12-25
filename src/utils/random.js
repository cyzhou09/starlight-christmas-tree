/**
 * 轻量随机数与数学工具
 * 全部使用确定性种子，因此改变粒子密度时树的“骨架”和枝条形态保持稳定，
 * 只会变得更密或更疏，不会每次拖动滑杆都长成另一棵树。
 */

/** mulberry32：快速、可重现的 32 位 PRNG，返回 [0, 1)。 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 标准正态分布（Box–Muller），用来做自然的云状散布，而不是均匀方块。 */
export function gaussian(random) {
  let u = 0;
  let v = 0;
  while (u === 0) u = random();
  while (v === 0) v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export const TAU = Math.PI * 2;

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** 平滑阶跃；比 THREE.MathUtils.smoothstep 更直观：t 在 [0,1] 间。 */
export function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** 按权重随机取一个索引。weights 不需要归一化。 */
export function pickWeighted(weights, random) {
  let total = 0;
  for (let i = 0; i < weights.length; i += 1) total += weights[i];
  let roll = random() * total;
  for (let i = 0; i < weights.length; i += 1) {
    roll -= weights[i];
    if (roll <= 0) return i;
  }
  return weights.length - 1;
}

/**
 * 把整数 total 按权重分配到各桶（最大余数法）。
 * 保证结果之和严格等于 total，适合分配“每层/每根枝臂有多少粒子”。
 */
export function distribute(total, weights) {
  const n = weights.length;
  if (n === 0) return [];
  const sum = weights.reduce((acc, w) => acc + Math.max(0, w), 0);
  if (sum <= 0) {
    const out = new Array(n).fill(0);
    for (let i = 0; i < total; i += 1) out[i % n] += 1;
    return out;
  }
  const raw = weights.map((w) => (Math.max(0, w) / sum) * total);
  const counts = raw.map((v) => Math.floor(v));
  let remainder = total - counts.reduce((acc, v) => acc + v, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction);
  let k = 0;
  while (remainder > 0 && order.length > 0) {
    counts[order[k % order.length].index] += 1;
    remainder -= 1;
    k += 1;
  }
  return counts;
}

/** 指数缓动，用于相机复位等短动画。 */
export function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** 简单节流/防抖：返回带 cancel 的包装函数。 */
export function debounce(fn, wait) {
  let timer = null;
  const wrapped = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, wait);
  };
  wrapped.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return wrapped;
}
