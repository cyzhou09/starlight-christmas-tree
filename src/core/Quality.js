/**
 * Quality — 设备画质判断 + 运行时性能守护
 * ---------------------------------------------------------------------------
 * 1) 初始档位：
 *      · URL `?quality=high|medium|low` 可强制（QA / 想手动选择的用户）；
 *      · 否则根据移动端/触屏、CPU 核数、内存、省流量与软件渲染器自动判断；
 *      · 软件渲染器（SwiftShader / llvmpipe 等）默认 low，避免低端机硬扛 bloom。
 * 2) 自动降档（PerformanceGovernor）：
 *      加载完成后持续采样 FPS；连续两个窗口低于阈值时触发一次降档，
 *      最多 3 次：降 DPR → 关雪/收辉光 → 减少树体绘制数量。
 *      `?adaptive=0` 可关闭，便于浏览器验收截图保持稳定。
 */

import { CONFIG } from '../config.js';

const VALID_TIERS = ['high', 'medium', 'low'];

/** 判断是否处于“触摸优先/移动设备”环境。 */
function isTouchFirst() {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(navigator.userAgent || '');
  return coarse || mobileUA;
}

/**
 * 解析 URL 与设备信息，决定初始画质。
 * @param {object} options
 * @param {string} [options.rendererName] WebGL UNMASKED_RENDERER_WEBGL 字符串
 * @param {URLSearchParams} [options.params]
 */
export function resolveQuality({ rendererName = '', params } = {}) {
  const search = params || new URLSearchParams(window.location.search);
  const requested = (search.get('quality') || '').toLowerCase();
  const adaptive = search.get('adaptive') !== '0' && CONFIG.adaptive.enabled !== false;

  let tier;
  let reason;

  if (VALID_TIERS.includes(requested)) {
    tier = requested;
    reason = 'url';
  } else {
    const cores = Number(navigator.hardwareConcurrency) || 4;
    const memory = Number(navigator.deviceMemory) || (isTouchFirst() ? 4 : 8);
    const saveData = Boolean(navigator.connection && navigator.connection.saveData);
    const touch = isTouchFirst();
    // SwiftShader / llvmpipe 等软件渲染器（常见于无头测试、远程桌面、无 GPU 虚拟机）
    const software = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(rendererName || '');

    if (saveData) {
      tier = 'low';
      reason = 'save-data';
    } else if (software) {
      tier = 'low';
      reason = 'software-renderer';
    } else if (touch) {
      if (cores >= 6 && memory >= 4) {
        tier = 'medium';
        reason = 'touch-device';
      } else {
        tier = 'low';
        reason = 'modest-touch-device';
      }
    } else if (cores <= 2 || memory <= 2) {
      tier = 'low';
      reason = 'modest-hardware';
    } else if (cores <= 4 || memory <= 4) {
      tier = 'medium';
      reason = 'modest-hardware';
    } else {
      tier = 'high';
      reason = 'desktop';
    }
  }

  return {
    tier,
    reason,
    requested: VALID_TIERS.includes(requested) ? requested : 'auto',
    adaptive,
    softwareRenderer: /swiftshader|llvmpipe|softpipe|software|basic render/i.test(rendererName || ''),
  };
}

/**
 * 性能守护：按窗口统计真实 FPS，连续低于阈值则触发降档回调。
 * 回调参数为 (level, fps)，level 从 1 开始。
 */
export class PerformanceGovernor {
  constructor({ onDowngrade, enabled = true, config = CONFIG.adaptive } = {}) {
    this.onDowngrade = onDowngrade;
    this.enabled = enabled;
    this.config = config;
    this.level = 0;
    this.fps = 0;
    this._frames = 0;
    this._elapsed = 0;
    this._lowWindows = 0;
    this._skipped = 0;
  }

  reset() {
    this._frames = 0;
    this._elapsed = 0;
    this._lowWindows = 0;
  }

  /**
   * @param {number} dt      本帧耗时（秒，已截断）
   * @param {number} elapsed 应用运行总时间（秒）
   */
  sample(dt, elapsed) {
    if (!this.enabled || this.level >= this.config.maxDowngrades) return;
    if (elapsed < this.config.warmupSeconds) return;

    // 切后台、断点、极端卡顿帧不纳入窗口，避免误判；顺带重置窗口。
    if (dt > 0.2) {
      this.reset();
      return;
    }

    this._frames += 1;
    this._elapsed += dt;

    if (this._elapsed < this.config.windowSeconds) return;

    const fps = this._frames / this._elapsed;
    this.fps = fps;

    if (fps < this.config.fpsThreshold) this._lowWindows += 1;
    else this._lowWindows = 0;

    this._frames = 0;
    this._elapsed = 0;

    if (this._lowWindows >= this.config.consecutiveWindows) {
      this.level += 1;
      this._lowWindows = 0;
      try {
        this.onDowngrade?.(this.level, fps);
      } catch (error) {
        console.warn('[Quality] downgrade callback failed', error);
      }
    }
  }
}
