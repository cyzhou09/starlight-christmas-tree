/**
 * ThemeAnimator — 主题色的平滑插值器
 * ---------------------------------------------------------------------------
 * 切换主题时，SceneApp 不需要重建任何粒子：所有材质每帧从本对象读取
 * “当前插值色板”。每个颜色/颜色数组在旧值与新值之间做指数缓动，
 * 因此整体色彩会像极光一样在约 1 秒内柔和过渡。
 *
 * palette 结构保持 themes.js 的色槽名：
 *   { foliage: Color[8], garland: Color[4], ornaments: Color[5],
 *     starCore, starEdge, ..., skyTop, ..., groundCool: Color }
 */

import * as THREE from 'three';
import {
  THEMES, DEFAULT_THEME, THEME_COLOR_KEYS,
} from '../themes.js';

/** 把主题定义里的十六进制颜色/数组转换成 THREE.Color 结构。 */
function flattenTheme(theme) {
  const source = (theme || THEMES[DEFAULT_THEME]).colors;
  const out = {};
  for (const key of THEME_COLOR_KEYS) {
    const value = source[key];
    if (Array.isArray(value)) {
      out[key] = value.map((hex) => new THREE.Color(hex));
    } else if (value !== undefined) {
      out[key] = new THREE.Color(value);
    }
  }
  return out;
}

export class ThemeAnimator {
  /** 过渡速度（越大越快）；1 - exp(-dt * speed)，约 1.2 秒可基本到位。 */
  constructor(initialTheme = DEFAULT_THEME, speed = 2.6) {
    const id = THEMES[initialTheme] ? initialTheme : DEFAULT_THEME;
    this.speed = speed;
    this.themeId = id;
    this.current = flattenTheme(THEMES[id]);
    this.target = flattenTheme(THEMES[id]);
  }

  /**
   * 切换目标主题。若 immediate 为 true 则直接跳到终态（初始化用）。
   * 连续快速切换时，从当前插值状态继续向新目标过渡，不会跳回旧主题。
   */
  setTheme(themeId, { immediate = false } = {}) {
    if (!THEMES[themeId]) return false;
    if (immediate) {
      this.themeId = themeId;
      this.current = flattenTheme(THEMES[themeId]);
      this.target = flattenTheme(THEMES[themeId]);
      return true;
    }
    if (themeId === this.themeId) return false;
    this.themeId = themeId;
    this.target = flattenTheme(THEMES[themeId]);
    return true;
  }

  /** 每帧调用，推进颜色插值。 */
  update(dt) {
    // 与帧率无关的指数缓动；dt 已被 SceneApp 限制，避免切后台回来瞬间跳色。
    const k = 1 - Math.exp(-Math.max(0, dt) * this.speed);
    for (const key of THEME_COLOR_KEYS) {
      const cur = this.current[key];
      const tgt = this.target[key];
      if (!cur || !tgt) continue;
      if (Array.isArray(cur)) {
        for (let i = 0; i < cur.length; i += 1) {
          if (tgt[i]) cur[i].lerp(tgt[i], k);
        }
      } else {
        cur.lerp(tgt, k);
      }
    }
  }

  /** 当前插值后的色板（材质每帧读取）。 */
  get palette() {
    return this.current;
  }
}
