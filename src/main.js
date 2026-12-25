/**
 * 星光粒子圣诞树 · 入口
 * ---------------------------------------------------------------------------
 * 启动流程：
 *   1. 读取初始状态（URL 参数 / 配置 / prefers-reduced-motion）；
 *   2. 先让加载遮罩绘制出来，再构建 SceneApp（WebGL 初始化、粒子生成、后期）；
 *   3. 用真实画质档位与状态创建控制面板，接上回调；
 *   4. 启动渲染循环、点亮几帧后淡出加载遮罩，并暴露 window.__XMAS__ 供 QA 读取只读状态。
 *
 * URL 可选参数（便于验收/调试，日常使用不需要）：
 *   ?quality=high|medium|low   强制画质档位
 *   ?adaptive=0                关闭自动降档（截图/录屏稳定）
 *   ?theme=golden|ice|classic|aurora  初始主题
 *   ?autoRotate=0|1            强制初始自动旋转开关
 *   ?intro=0                   跳过开场（现约 12.4 秒），直接落到成品落款布局（QA 基线/调试）
 *   ?intro=1                   在 prefers-reduced-motion 下仍强制播放开场
 */

import { CONFIG } from './config.js';
import { THEMES, DEFAULT_THEME } from './themes.js';
import { SceneApp } from './core/SceneApp.js';
import { createUI } from './ui/ControlPanel.js';

const search = new URLSearchParams(window.location.search);
const canvas = document.getElementById('scene-canvas');

const prefersReducedMotion = (() => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
})();

/** 初始主题：URL 参数优先，非法值回退到默认。 */
const requestedTheme = search.get('theme');
const themeId = THEMES[requestedTheme] ? requestedTheme : DEFAULT_THEME;

/** 初始自动旋转：URL 可强制；否则尊重 prefers-reduced-motion。 */
const autoRotateParam = search.get('autoRotate');
const autoRotate = autoRotateParam === '1'
  ? true
  : autoRotateParam === '0'
    ? false
    : CONFIG.autoRotate.defaultEnabled && !prefersReducedMotion;

/** 传给 SceneApp 与 UI 的初始状态，两边共享同一份，避免首屏控件与画面不一致。 */
const initial = {
  theme: themeId,
  density: CONFIG.density.default,
  autoRotate,
  rotateSpeed: CONFIG.autoRotate.speedDefault,
  twinkle: CONFIG.twinkle.strengthDefault,
  bloom: CONFIG.bloom.strengthDefault,
  snow: CONFIG.snow.enabled,
};

/** 找不到 UI 模块/构建 UI 失败时的兜底基准数（高画质）。 */
const FALLBACK_BASE_COUNT = CONFIG.quality.high.foliage
  + CONFIG.quality.high.garland
  + CONFIG.quality.high.ornaments;

let app = null;
let ui = null;

/* ── 回调：控件 → 场景。app 可能尚未创建，统一用可选链保护。 ───────────── */
const callbacks = {
  onDensity: (value) => app?.setDensity(value),
  onAutoRotate: (enabled) => app?.setAutoRotate(enabled),
  onRotateSpeed: (value) => app?.setRotateSpeed(value),
  onTwinkle: (value) => app?.setTwinkle(value),
  onBloom: (value) => app?.setBloom(value),
  onTheme: (id) => app?.setTheme(id),
  onSnow: (enabled) => app?.setSnow(enabled),
  onResetView: () => app?.resetView(),
  onReplayIntro: () => app?.replayIntro(),
  onSkipIntro: () => app?.skipIntro(),
};

function mountUI(state, baseParticleCount) {
  if (ui) return ui;
  ui = createUI({
    initial: state,
    baseParticleCount,
    callbacks,
  });
  return ui;
}

/** 最简的兜底错误展示（仅当 UI 模块自身出错时使用）。 */
function failBare(message) {
  const loader = document.getElementById('loader');
  if (!loader) return;
  loader.classList.remove('is-loaded');
  loader.style.display = 'flex';
  loader.innerHTML = `
    <div style="max-width: 420px; padding: 32px; text-align: center; color: #ffe9c4; font-family: 'Songti SC','SimSun',serif;">
      <div style="font-size: 28px; letter-spacing: .12em; margin-bottom: 14px;">星光暂时隐入云后</div>
      <div style="font-size: 14px; line-height: 1.9; opacity: .8;">${message}</div>
    </div>`;
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function boot() {
  const bootStartedAt = performance.now();

  // 先让 HTML/CSS 的加载遮罩真正绘制一帧，再进入同步的粒子生成阶段。
  await nextFrame();

  try {
    app = new SceneApp({
      canvas,
      initial,
      onContextLost: () => {
        ui?.failLoading?.('图形上下文丢失，请刷新页面重新点亮这棵树。');
      },
    });
  } catch (error) {
    console.error('[星光粒子圣诞树] WebGL 初始化失败', error);
    try {
      mountUI(initial, FALLBACK_BASE_COUNT);
    } catch { /* UI 也不行就走兜底 */ }
    const message = /webgl|context/i.test(String(error?.message || error))
      ? '当前浏览器未能创建 WebGL2 画面。请使用新版 Chrome / Edge / Safari / Firefox，并确认已开启硬件加速后刷新页面。'
      : `场景初始化失败：${error?.message || error}`;
    if (ui?.failLoading) ui.failLoading(message);
    else failBare(message);
    window.__XMAS__ = {
      version: CONFIG.version,
      getState: () => ({ ready: false, error: String(error?.message || error) }),
    };
    return;
  }

  // 用真实画质档位与状态挂载面板；之后由 app 精确回填粒子数与画质提示。
  mountUI(app.getUIState(), app.baseParticleCount);
  app.attachUI(ui);

  // QA/调试状态钩子：getState 只读；replayIntro/skipIntro 便于自动化真实开场流程。
  window.__XMAS__ = {
    version: CONFIG.version,
    getState: () => app.getState(),
    replayIntro: () => app?.replayIntro(),
    skipIntro: () => app?.skipIntro(),
    // 逐帧 QA：把开场定格在 t 秒（默认暂停）/ 继续播放；不影响正常用户流程。
    seekIntro: (seconds, paused = true) => app?.seekIntro(seconds, paused),
    resumeIntro: () => app?.resumeIntro(),
  };

  ui.setProgress?.(0.42, '将星光缀上松枝');

  app.start();
  await nextFrame();
  await nextFrame();

  ui.setProgress?.(0.72, '点亮树顶的星芒');
  await nextFrame();

  ui.setProgress?.(0.9, '让雪落进夜色');
  await nextFrame();
  await nextFrame();

  // 让加载提示至少停留一小会儿，避免一闪而过；同时保证首帧已经真实渲染。
  const minimumVisibleMs = 900;
  const remaining = minimumVisibleMs - (performance.now() - bootStartedAt);
  if (remaining > 0) await wait(remaining);

  ui.setProgress?.(1, '圣诞夜已就绪');
  await nextFrame();

  // ready=true 后先给 UI 设置好开场/落款状态，再淡出 loader；
  // 开场时间等到 loader 完全隐藏后才开始计时（app.startIntro），
  // 这样用户看到的第一帧星轨是完整的，不会被加载遮罩吃掉前 0.8 秒。
  app.setReady(true);
  const fade = ui.finishLoading?.();
  if (fade && typeof fade.then === 'function') {
    try {
      await fade;
    } catch { /* loader 收尾异常不影响场景 */ }
  } else {
    await nextFrame();
    await nextFrame();
  }
  app.startIntro?.();
}

// 模块脚本在 DOM 解析完成后执行；仍兜底监听 DOMContentLoaded，方便未来挪到 head。
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { boot(); }, { once: true });
} else {
  boot();
}

