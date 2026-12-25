/**
 * 星光粒子圣诞树 · UI 控制器
 * ---------------------------------------------------------------------------
 * 对外入口（由 src/main.js 调用）：
 *   createUI({ initial, baseParticleCount, callbacks }) -> ui
 *
 * 职责边界：
 *   - 只操作本项目的 DOM / CSS 变量，不发起网络请求，不改 URL，不依赖外部库；
 *   - 主题由 THEMES / THEME_ORDER 动态生成，切换时立即更新 aria-pressed、
 *     html[data-theme] 与 --accent 系列 CSS 变量，再通知 onTheme；
 *   - WebGL / 场景状态全部由 Lead 的 main.js 负责，这里只发出回调；
 *   - 加载遮罩由 setProgress / finishLoading / failLoading 驱动。
 *
 * 状态类名（便于 Lead 与 QA 观察）：
 *   body.is-loading     初始加载中（index.html 自带）
 *   body.is-ready       finishLoading 后显示主 UI（.reveal 入场动画由此触发）
 *   body.is-entering    UI 首次入场的短暂窗口（约 1.3s，用于 launcher 错峰）
 *   body.is-panel-open  控制面板已展开（桌面侧栏 / 移动端底部抽屉）
 *   body.is-intro-playing / is-finalizing / is-finale
 *                       出场状态机（setIntroState，由 SceneApp 的 intro 时间线调用）
 *   body.is-title-settled 标题淡入的 0.95s 兜底标记（仅 finalizing 期间短暂使用）
 *   body.is-loaded      loader 已完成淡出并 hidden
 *   #loader.is-loaded   loader 正在淡出
 *   #loader.is-error    failLoading 后的错误态
 *
 * 出场相关 API：
 *   callbacks.onSkipIntro()       点击 #skip-intro
 *   callbacks.onReplayIntro()     点击 #replay-intro（先关面板，不聚焦 launcher）
 *   ui.setIntroState(state)       'playing' | 'finalizing' | 'finale'
 */

import { THEMES, THEME_ORDER, DEFAULT_THEME } from '../themes.js';

/* ── 常量 / 兜底值（与 src/config.js 的默认值保持一致；initial 永远优先） ── */
const FALLBACK_BASE_COUNT = 25700; // 100% 密度时的近似树体光尘数
const FALLBACK_THEME = THEMES[DEFAULT_THEME] ? DEFAULT_THEME : THEME_ORDER[0];
const DEFAULTS = {
  density: 1,
  autoRotate: true,
  rotateSpeed: 0.34,
  twinkle: 0.65,
  bloom: 0.5,
  snow: true,
};
const MOBILE_QUERY = '(max-width: 820px)';
const SPARK_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.5C12.6 8.6 15.4 11.4 21.5 12C15.4 12.6 12.6 15.4 12 21.5C11.4 15.4 8.6 12.6 2.5 12C8.6 11.4 11.4 8.6 12 2.5Z" fill="currentColor"/></svg>';

/* ── 小工具 ─────────────────────────────────────────────────────────────── */
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const toNumber = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
/** 12,399 → "12,399"（用 en-US 分组，避免不同地区分隔符差异） */
const formatCount = (n) => Math.max(0, Math.round(n)).toLocaleString('en-US');
const $ = (id) => document.getElementById(id);

export function createUI({ initial = {}, baseParticleCount, callbacks = {} } = {}) {
  const body = document.body;
  const root = document.documentElement;
  const initialValues = { ...DEFAULTS, ...(initial || {}) };

  /* ── DOM 引用（全部为契约 / index.html 中的稳定节点） ───────────────── */
  const els = {
    loader: $('loader'),
    loaderProgress: $('loader-progress'),
    loaderFill: $('loader-fill'),
    loaderPercent: $('loader-percent'),
    loaderLabel: $('loader-label'),
    loaderError: $('loader-error'),
    loaderErrorText: $('loader-error-text'),
    ui: $('ui'),
    panel: $('panel'),
    panelBody: $('panel-body'),
    panelClose: $('panel-close'),
    panelLauncher: $('panel-launcher'),
    replayIntro: $('replay-intro'),
    skipIntro: $('skip-intro'),
    panelBackdrop: $('panel-backdrop'),
    density: $('density'),
    densityValue: $('density-value'),
    densityCount: $('density-count'),
    autoRotate: $('auto-rotate'),
    rotateSpeed: $('rotate-speed'),
    rotateSpeedValue: $('rotate-speed-value'),
    rotateSpeedHint: $('rotate-speed-hint'),
    speedField: $('speed-field'),
    twinkle: $('twinkle'),
    twinkleValue: $('twinkle-value'),
    bloom: $('bloom'),
    bloomValue: $('bloom-value'),
    themes: $('themes'),
    themeHint: $('theme-hint'),
    snow: $('snow'),
    resetView: $('reset-view'),
    qualityBadge: $('quality-badge'),
    toast: $('toast'),
  };

  /* ── 运行时状态 ─────────────────────────────────────────────────────── */
  const mq = window.matchMedia(MOBILE_QUERY);
  const prefersReducedMotion = () =>
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const baseCount =
    Number.isFinite(Number(baseParticleCount)) && Number(baseParticleCount) > 0
      ? Number(baseParticleCount)
      : FALLBACK_BASE_COUNT;

  let currentTheme = THEMES[initialValues.theme] ? initialValues.theme : FALLBACK_THEME;
  let ready = false; // finishLoading 之后为 true
  let loaderHidden = false;
  let errorShown = false;
  let finishPromise = null;
  let finishTimer = 0;
  let finishDone = false;

  // 面板目标状态：所有屏幕尺寸都默认收起，由顶部图标显式打开。
  let panelOpen = false;
  let openTimer = 0;
  let enterTimer = 0;
  let closeTimer = 0;
  let lastFocusedBeforePanel = null;
  let toastTimer = 0;
  // 出场状态机：null 表示尚未收到 setIntroState（兼容旧行为：chrome 正常显示）
  let introState = null;
  let titleSettleTimer = 0;

  /* ── 回调派发（缺省时静默忽略；不吞异常，方便 QA 暴露集成问题） ───── */
  const emit = (name, ...args) => {
    const fn = callbacks && callbacks[name];
    if (typeof fn === 'function') fn(...args);
  };

  /* ═══════════════════════════════════════════════════════════════════
     1. 滑杆：数值文本、--pct 填充、aria-valuetext、回调
     ═══════════════════════════════════════════════════════════════════ */
  function setFill(input) {
    const min = toNumber(input.min, 0);
    const max = toNumber(input.max, 100);
    const value = toNumber(input.value, min);
    const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--pct', `${clamp(pct, 0, 100).toFixed(2)}%`);
  }

  const estimateDensityCount = () => baseCount * (toNumber(els.density.value, 100) / 100);

  function writeDensityCount(count) {
    els.densityCount.textContent = `约 ${formatCount(count)} 粒光尘`;
    els.density.setAttribute(
      'aria-valuetext',
      `粒子密度 ${Math.round(toNumber(els.density.value, 100))}%，约 ${formatCount(count)} 粒光尘`
    );
  }

  function syncDensity({ call = false } = {}) {
    const pct = Math.round(toNumber(els.density.value, 100));
    els.densityValue.textContent = `${pct}%`;
    setFill(els.density);
    writeDensityCount(estimateDensityCount());
    if (call) emit('onDensity', pct / 100);
  }

  function syncTwinkle({ call = false } = {}) {
    const v = clamp(Math.round(toNumber(els.twinkle.value, 65)), 0, 100);
    els.twinkleValue.textContent = `${v}%`;
    setFill(els.twinkle);
    els.twinkle.setAttribute('aria-valuetext', `闪烁强度 ${v}%`);
    if (call) emit('onTwinkle', v / 100);
  }

  function syncBloom({ call = false } = {}) {
    const v = clamp(Math.round(toNumber(els.bloom.value, 50)), 0, 100);
    els.bloomValue.textContent = `${v}%`;
    setFill(els.bloom);
    els.bloom.setAttribute('aria-valuetext', `辉光强度 ${v}%`);
    if (call) emit('onBloom', v / 100);
  }

  function syncRotateSpeed({ call = false } = {}) {
    const v = clamp(Math.round(toNumber(els.rotateSpeed.value, 34)), 0, 100);
    const on = els.autoRotate.checked;
    els.rotateSpeedValue.textContent = `${v}%`;
    setFill(els.rotateSpeed);
    els.rotateSpeed.setAttribute('aria-valuetext', `旋转速度 ${v}%${on ? '' : '（自动旋转已暂停）'}`);
    if (call) emit('onRotateSpeed', v / 100);
  }

  function syncAutoRotate({ call = false } = {}) {
    const on = Boolean(els.autoRotate.checked);
    // 关闭时视觉降权，但仍可调；用一行小字说明，避免“拖了没反应”的误解
    els.speedField.classList.toggle('is-dormant', !on);
    els.rotateSpeedHint.hidden = on;
    syncRotateSpeed();
    if (call) emit('onAutoRotate', on);
  }

  function syncSnow({ call = false } = {}) {
    const on = Boolean(els.snow.checked);
    // 目前样式由 :checked 驱动，这里保留同步钩子，方便以后加副标题/提示
    els.snow.setAttribute('aria-checked', String(on));
    if (call) emit('onSnow', on);
  }

  /* ═══════════════════════════════════════════════════════════════════
     2. 主题：动态生成卡片 + CSS 变量 + 选中态
     ═══════════════════════════════════════════════════════════════════ */
  function renderThemes() {
    if (!els.themes) return;
    const fragment = document.createDocumentFragment();

    for (const id of THEME_ORDER) {
      const theme = THEMES[id];
      if (!theme) continue;
      const accent = (theme.ui && theme.ui.accent) || '#f2cf96';
      const accentRgb = (theme.ui && theme.ui.accentRgb) || '242, 207, 150';
      const accentGlowRgb = (theme.ui && theme.ui.accentGlowRgb) || '255, 208, 135';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-card';
      btn.dataset.theme = id;
      btn.setAttribute('aria-pressed', 'false');
      btn.style.setProperty('--card-accent', accent);
      btn.style.setProperty('--card-accent-rgb', accentRgb);
      btn.style.setProperty('--card-accent-glow-rgb', accentGlowRgb);
      if (theme.caption) btn.title = theme.caption;

      const dots = document.createElement('span');
      dots.className = 'theme-card__dots';
      dots.setAttribute('aria-hidden', 'true');
      for (const color of (theme.swatch || []).slice(0, 4)) {
        const dot = document.createElement('span');
        dot.className = 'theme-card__dot';
        dot.style.setProperty('--dot', color);
        dots.appendChild(dot);
      }

      const name = document.createElement('span');
      name.className = 'theme-card__name';
      name.textContent = theme.name || id;

      const en = document.createElement('span');
      en.className = 'theme-card__en';
      en.textContent = theme.nameEn || '';

      const mark = document.createElement('span');
      mark.className = 'theme-card__mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.innerHTML = SPARK_SVG;

      btn.append(dots, name, en, mark);
      btn.addEventListener('click', () => applyTheme(id, { call: true, animateHint: true }));
      fragment.appendChild(btn);
    }

    els.themes.replaceChildren(fragment);
  }

  /**
   * 立即同步主题：CSS 变量 → html[data-theme] → 按钮 aria-pressed → hint → 回调。
   * 不等待 WebGL 换色完成（Lead 的 1.2s 插值只影响场景）。
   */
  function applyTheme(themeId, { call = false, animateHint = false } = {}) {
    const id = THEMES[themeId] ? themeId : FALLBACK_THEME;
    const theme = THEMES[id];
    if (!theme) return;
    const previous = currentTheme;
    currentTheme = id;

    const uiTheme = theme.ui || {};
    root.dataset.theme = id;
    root.style.setProperty('--accent', uiTheme.accent || '#f2cf96');
    root.style.setProperty('--accent-bright', uiTheme.accentBright || '#ffe5b5');
    root.style.setProperty('--accent-rgb', uiTheme.accentRgb || '242, 207, 150');
    root.style.setProperty('--accent-glow-rgb', uiTheme.accentGlowRgb || '255, 208, 135');

    if (els.themes) {
      els.themes.querySelectorAll('.theme-card').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.theme === id));
      });
    }

    if (els.themeHint) {
      els.themeHint.textContent = theme.hint || '';
      if (animateHint && previous !== id && !prefersReducedMotion() && typeof els.themeHint.animate === 'function') {
        els.themeHint.animate(
          [
            { opacity: 0, transform: 'translateY(3px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 380, easing: 'cubic-bezier(.22,.7,.2,1)' }
        );
      }
    }

    if (call) emit('onTheme', id);
  }

  /* ═══════════════════════════════════════════════════════════════════
     3. 面板开合 / 遮罩 / 焦点管理
     ═══════════════════════════════════════════════════════════════════ */
  const isMobile = () => mq.matches;
  const panelIsShown = () => ready && panelOpen;
  /** 开场 / 收尾阶段：除 skip 外的 chrome 全部隐藏（CSS 同步处理显隐） */
  const isChromeHidden = () => introState === 'playing' || introState === 'finalizing';
  const focusIsInside = (el) => {
    const active = document.activeElement;
    return !!(el && active && (active === el || el.contains(active)));
  };

  /** 把“面板应当显示吗”同步到 DOM；加载完成前始终不显示。 */
  function syncPanelState() {
    const show = panelIsShown();
    const mobile = isMobile();

    if (show) body.classList.remove('is-panel-closing');
    body.classList.toggle('is-panel-open', show);
    if (els.panel) {
      els.panel.inert = !show;
      if (show) els.panel.removeAttribute('aria-hidden');
      else els.panel.setAttribute('aria-hidden', 'true');
      // 仅在移动端作为模态抽屉时声明 dialog；桌面是常驻侧栏（aside）
      if (show && mobile) {
        els.panel.setAttribute('role', 'dialog');
        els.panel.setAttribute('aria-modal', 'true');
      } else {
        els.panel.removeAttribute('role');
        els.panel.removeAttribute('aria-modal');
      }
    }
    if (els.panelLauncher) {
      els.panelLauncher.inert = show || isChromeHidden();
      els.panelLauncher.setAttribute('aria-expanded', String(show));
    }
    if (els.replayIntro) els.replayIntro.inert = isChromeHidden();
    if (els.skipIntro) els.skipIntro.inert = introState !== 'playing';
    if (els.panelBackdrop) els.panelBackdrop.inert = !show;
  }

  function getPanelFocusable() {
    if (!els.panel) return [];
    return Array.from(
      els.panel.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      )
    ).filter((el) => el.getClientRects().length > 0 && !el.closest('[hidden]'));
  }

  function openPanel({ focus = true } = {}) {
    // 开场 / 换场期间面板保持关闭（launcher 也已隐藏；这里防程序化/键盘误开）
    if (introState === 'playing' || introState === 'finalizing') return;
    window.clearTimeout(closeTimer);
    body.classList.remove('is-panel-closing');
    if (!ready) {
      panelOpen = true;
      return;
    }
    if (panelOpen && body.classList.contains('is-panel-open')) return;
    panelOpen = true;
    window.clearTimeout(openTimer);
    syncPanelState();
    if (focus) {
      // 等 inert 移除后再聚焦，避免 Safari 等浏览器忽略 focus
      lastFocusedBeforePanel = document.activeElement;
      window.requestAnimationFrame(() => {
        if (panelIsShown() && els.panelClose) els.panelClose.focus({ preventScroll: true });
      });
    }
  }

  /**
   * 收起面板：
   *  - #panel 的可见状态（is-panel-open / inert / aria）立即切换，保证状态可读、焦点可归还；
   *  - 非 reduced-motion 时额外挂 .is-panel-closing 约 340ms，让 .panel__surface 播放离场动画；
   *  - 动画窗口结束（或被再次打开）后立即回到隐藏态。重复调用安全。
   */
  function closePanel({ restoreFocus = true } = {}) {
    window.clearTimeout(openTimer);
    const wasShown = panelIsShown();
    panelOpen = false;
    const reduced = prefersReducedMotion();
    const animateOut = wasShown && !reduced;

    window.clearTimeout(closeTimer);
    if (animateOut) body.classList.add('is-panel-closing');
    else body.classList.remove('is-panel-closing');

    syncPanelState();

    if (restoreFocus && wasShown && els.panelLauncher) {
      // 优先回到入口按钮；如果焦点本来就在面板外（如桌面点关闭），也回到 launcher 以保持可继续操作
      window.requestAnimationFrame(() => {
        const target = els.panelLauncher;
        if (target && !target.inert && !panelIsShown()) target.focus({ preventScroll: true });
      });
    }

    if (animateOut) {
      closeTimer = window.setTimeout(() => {
        closeTimer = 0;
        body.classList.remove('is-panel-closing');
      }, 340);
    }

    lastFocusedBeforePanel = null;
  }

  /** 断点切换：移动端收起模态抽屉；桌面保留用户当前的开合状态。 */
  function handleBreakpointChange() {
    if (!ready) return;
    if (isMobile() && panelOpen) closePanel({ restoreFocus: false });
    else syncPanelState();
  }

  /* ═══════════════════════════════════════════════════════════════════
     4. 出场状态机（SceneApp 调用）：playing → finalizing → finale
        - 可在 finishLoading() 之前调用：body class 立即写入，焦点动作等 ready 后再做；
        - 不覆盖 finishLoading 的 is-ready/is-entering/is-loaded，finishLoading 也不覆盖这里的类；
        - 面板在所有阶段都保持关闭；用户只在 finale 点 launcher 打开。
     ═══════════════════════════════════════════════════════════════════ */
  function setIntroState(state) {
    if (state !== 'playing' && state !== 'finalizing' && state !== 'finale') return;

    const previous = introState;
    const activeBefore = document.activeElement;
    const wasOnSkip = focusIsInside(els.skipIntro);
    introState = state;

    window.clearTimeout(titleSettleTimer);
    titleSettleTimer = 0;

    // 开场 / 收尾期间面板必须关闭，且不把焦点交给 launcher
    if (state === 'playing' || state === 'finalizing') {
      if (panelOpen || panelIsShown()) closePanel({ restoreFocus: false });
    } else if ((previous === 'playing' || previous === 'finalizing') && (panelOpen || panelIsShown())) {
      closePanel({ restoreFocus: false });
    }

    body.classList.remove('is-intro-playing', 'is-finalizing', 'is-finale', 'is-title-settled');
    body.classList.add(
      state === 'playing' ? 'is-intro-playing' : state === 'finalizing' ? 'is-finalizing' : 'is-finale'
    );

    // 重新同步面板 / launcher / replay / skip 的 inert 与 aria
    syncPanelState();

    // finalizing：标题淡入；0.95s 兜底强制终态，避免无头/后台不推合成帧时计算样式卡在 opacity 0
    if (state === 'finalizing' && !prefersReducedMotion()) {
      titleSettleTimer = window.setTimeout(() => {
        if (introState === 'finalizing') body.classList.add('is-title-settled');
      }, 950);
    }

    if (state === 'playing') {
      // 仅当焦点来自即将隐藏的控件（replay / launcher / 面板内 / skip）时交给 skip；
      // 初次开场焦点在 body 时不主动抢焦点（避免截图出现 focus ring），Tab 仍可到 skip。
      const fromHiddenControl =
        activeBefore &&
        activeBefore !== document.body &&
        activeBefore !== document.documentElement &&
        (activeBefore === els.replayIntro ||
          activeBefore === els.panelLauncher ||
          activeBefore === els.skipIntro ||
          (els.panel && els.panel.contains(activeBefore)));
      if (ready && fromHiddenControl && els.skipIntro) {
        window.requestAnimationFrame(() => {
          if (introState === 'playing' && ready && els.skipIntro && !els.skipIntro.inert) {
            els.skipIntro.focus({ preventScroll: true });
          }
        });
      }
    } else if (state === 'finalizing') {
      // skip 即将隐藏：不要让焦点留在不可见元素上（finale 时再按需交给 launcher）
      if (wasOnSkip) {
        try {
          if (document.activeElement && typeof document.activeElement.blur === 'function') {
            document.activeElement.blur();
          }
        } catch (e) { /* ignore */ }
      }
    } else if (state === 'finale') {
      // 若焦点原本在 skip（点击跳过 / 键盘触发），收尾时交给已可见的 launcher
      if (wasOnSkip && ready && els.panelLauncher && !panelIsShown()) {
        window.requestAnimationFrame(() => {
          if (introState === 'finale' && ready && !panelIsShown() && els.panelLauncher && !els.panelLauncher.inert) {
            els.panelLauncher.focus({ preventScroll: true });
          }
        });
      }
    }
  }

  /* ═══════════════════════════════════════════════════════════════════
     5. 加载遮罩
     ═══════════════════════════════════════════════════════════════════ */
  function setProgress(fraction, label) {
    if (loaderHidden || !els.loader) return;
    const f = clamp(toNumber(fraction, 0), 0, 1);
    const pct = Math.round(f * 100);
    if (els.loaderFill) {
      els.loaderFill.style.width = `${(f * 100).toFixed(2)}%`;
      els.loaderFill.classList.toggle('is-empty', f <= 0);
    }
    if (els.loaderPercent) els.loaderPercent.textContent = `${pct}%`;
    if (els.loaderProgress) els.loaderProgress.setAttribute('aria-valuenow', String(pct));
    if (typeof label === 'string' && label.trim()) {
      if (els.loaderLabel) els.loaderLabel.textContent = label.trim();
      if (els.loaderLabel) els.loaderLabel.dataset.touched = 'true';
    }
  }

  function failLoading(message) {
    if (loaderHidden || ready || !els.loader) return;
    errorShown = true;
    window.clearTimeout(openTimer);
    window.clearTimeout(enterTimer);
    const msg =
      String(message == null ? '' : message).trim() ||
      '星夜未能点亮。请刷新页面，或换用支持 WebGL 2 的浏览器后重试。';
    if (els.loaderErrorText) els.loaderErrorText.textContent = msg;
    if (els.loaderError) els.loaderError.hidden = false;
    els.loader.classList.add('is-error');
    els.loader.setAttribute('aria-busy', 'false');
    if (els.loaderProgress) els.loaderProgress.setAttribute('aria-valuenow', '0');
    if (els.loaderLabel) els.loaderLabel.textContent = '星夜未能点亮';
    body.classList.remove('is-loading');
  }

  function finishLoading() {
    if (finishPromise) return finishPromise;
    if (loaderHidden || !els.loader) {
      finishPromise = Promise.resolve();
      return finishPromise;
    }

    const reduced = prefersReducedMotion();
    const loader = els.loader;

    finishPromise = new Promise((resolve) => {
      // 收尾：若 Lead 没把进度推到 100%，这里补齐（错误态不覆盖）
      if (!errorShown) {
        setProgress(1);
        if (els.loaderLabel && els.loaderLabel.dataset.touched !== 'true') {
          els.loaderLabel.textContent = '星光已就绪';
        }
      }

      ready = true;
      body.classList.remove('is-loading');
      body.classList.add('is-ready');
      if (els.ui) els.ui.inert = false;

      // 入场节奏：标题在 loader 淡出时已经浮现；面板稍晚滑入；移动端 launcher 再晚一点
      window.clearTimeout(openTimer);
      window.clearTimeout(enterTimer);
      window.clearTimeout(closeTimer);
      body.classList.remove('is-panel-closing');
      if (reduced) {
        syncPanelState();
      } else {
        body.classList.add('is-entering');
        if (panelOpen) {
          openTimer = window.setTimeout(() => {
            if (ready && panelOpen) syncPanelState();
          }, 380);
        } else {
          syncPanelState();
        }
        enterTimer = window.setTimeout(() => body.classList.remove('is-entering'), 1300);
      }

      loader.setAttribute('aria-busy', 'false');
      loader.classList.add('is-loaded');

      const finishHide = () => {
        if (finishDone) return;
        finishDone = true;
        window.clearTimeout(finishTimer);
        loader.removeEventListener('transitionend', onTransitionEnd);
        loaderHidden = true;
        loader.hidden = true;
        loader.setAttribute('aria-hidden', 'true');
        body.classList.add('is-loaded');
        resolve();
      };
      const onTransitionEnd = (event) => {
        if (event.target === loader && event.propertyName === 'opacity') finishHide();
      };
      loader.addEventListener('transitionend', onTransitionEnd);
      // transitionend 在 reduced-motion / 元素不可见 / 过渡被跳过时可能不触发，兜底
      finishTimer = window.setTimeout(finishHide, reduced ? 400 : 1050);
    });

    return finishPromise;
  }

  /* ═══════════════════════════════════════════════════════════════════
     5. 轻提示
     ═══════════════════════════════════════════════════════════════════ */
  function showToast(text) {
    if (!els.toast) return;
    const msg = String(text == null ? '' : text).trim();
    window.clearTimeout(toastTimer);
    if (!msg) {
      els.toast.classList.remove('is-visible');
      return;
    }
    els.toast.textContent = msg;
    els.toast.classList.remove('is-visible');
    // 强制一次重排，确保连续 showToast 也能重新播放淡入
    void els.toast.offsetWidth;
    els.toast.classList.add('is-visible');
    toastTimer = window.setTimeout(() => els.toast.classList.remove('is-visible'), 2600);
  }

  /* ═══════════════════════════════════════════════════════════════════
     6. 初始化：把 initial 写进 DOM（不依赖 HTML 默认值）
     ═══════════════════════════════════════════════════════════════════ */
  function initValues() {
    // 密度：0.35–1.5 → 35–150（step 5）
    const densityPct = clamp(Math.round((toNumber(initialValues.density, DEFAULTS.density) * 100) / 5) * 5, 35, 150);
    els.density.value = String(densityPct);
    // 速度 / 闪烁 / 辉光：0–1 → 0–100
    els.rotateSpeed.value = String(clamp(Math.round(toNumber(initialValues.rotateSpeed, DEFAULTS.rotateSpeed) * 100), 0, 100));
    els.twinkle.value = String(clamp(Math.round(toNumber(initialValues.twinkle, DEFAULTS.twinkle) * 100), 0, 100));
    els.bloom.value = String(clamp(Math.round(toNumber(initialValues.bloom, DEFAULTS.bloom) * 100), 0, 100));
    // 开关
    els.autoRotate.checked = initialValues.autoRotate !== false;
    els.snow.checked = initialValues.snow !== false;

    syncDensity();
    syncTwinkle();
    syncBloom();
    syncAutoRotate();
    syncSnow();
  }

  function bindEvents() {
    // 滑杆：input 即时更新 + 回调
    if (els.density) els.density.addEventListener('input', () => syncDensity({ call: true }));
    if (els.twinkle) els.twinkle.addEventListener('input', () => syncTwinkle({ call: true }));
    if (els.bloom) els.bloom.addEventListener('input', () => syncBloom({ call: true }));
    if (els.rotateSpeed) els.rotateSpeed.addEventListener('input', () => syncRotateSpeed({ call: true }));

    // 开关：真实 checkbox 的 change 事件
    if (els.autoRotate) els.autoRotate.addEventListener('change', () => syncAutoRotate({ call: true }));
    if (els.snow) els.snow.addEventListener('change', () => syncSnow({ call: true }));

    // 复位视角
    if (els.resetView) {
      els.resetView.addEventListener('click', () => {
        emit('onResetView');
      });
    }

    // 面板开合
    if (els.panelLauncher) els.panelLauncher.addEventListener('click', () => openPanel({ focus: true }));

    // 跳过开场：立即结束 UI 的开场态（乐观更新；SceneApp 的 onSkipIntro 可再次 setIntroState，幂等）
    if (els.skipIntro) {
      els.skipIntro.addEventListener('click', () => {
        if (!body.classList.contains('is-intro-playing') && introState !== 'playing') return;
        setIntroState('finale');
        emit('onSkipIntro');
      });
    }

    // 重播开场：若面板已开，先关闭（不聚焦 launcher），再切到 playing 并通知 SceneApp
    if (els.replayIntro) {
      els.replayIntro.addEventListener('click', () => {
        if (body.classList.contains('is-intro-playing') || body.classList.contains('is-finalizing')) return;
        if (panelOpen || panelIsShown()) closePanel({ restoreFocus: false });
        setIntroState('playing');
        emit('onReplayIntro');
      });
    }

    if (els.panelClose) els.panelClose.addEventListener('click', () => closePanel({ restoreFocus: true }));
    if (els.panelBackdrop) {
      els.panelBackdrop.addEventListener('click', () => closePanel({ restoreFocus: true }));
      // 抽屉打开时阻止遮罩上的手势滚动（页面本身无滚动，双保险）
      els.panelBackdrop.addEventListener(
        'touchmove',
        (event) => {
          if (isMobile() && panelIsShown()) event.preventDefault();
        },
        { passive: false }
      );
    }

    // 键盘：Esc 关闭（桌面 / 移动端）；移动端抽屉打开时 Tab 焦点循环
    document.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape' || event.key === 'Esc') {
        if (ready && panelIsShown()) {
          event.preventDefault();
          closePanel({ restoreFocus: true });
        }
        return;
      }
      if (event.key === 'Tab' && ready && panelIsShown() && isMobile() && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const focusables = getPanelFocusable();
        if (!focusables.length) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        const inside = els.panel.contains(active);
        if (event.shiftKey) {
          if (!inside || active === first) {
            event.preventDefault();
            last.focus({ preventScroll: true });
          }
        } else if (!inside || active === last) {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
    });

    // 断点切换
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', handleBreakpointChange);
    else if (typeof mq.addListener === 'function') mq.addListener(handleBreakpointChange);
  }

  /* ── 启动 ──────────────────────────────────────────────────────────── */
  renderThemes();
  bindEvents();
  initValues();
  applyTheme(currentTheme, { call: false });
  // 加载期间：UI 不可见、不可聚焦、面板不参与 Tab 顺序
  if (els.ui) els.ui.inert = true;
  syncPanelState();

  /* ── 对外 API ─────────────────────────────────────────────────────── */
  return {
    setProgress,
    finishLoading,
    failLoading,
    setParticleCount(n) {
      const count = Number(n);
      if (!Number.isFinite(count) || count < 0) return;
      writeDensityCount(count);
    },
    setQuality(tier) {
      if (!els.qualityBadge) return;
      const isLow = tier === 'low';
      els.qualityBadge.hidden = !isLow;
      if (els.panel) els.panel.dataset.quality = tier || 'high';
    },
    setTheme(themeId) {
      applyTheme(themeId, { call: false, animateHint: true });
    },
    /**
     * 出场状态机（SceneApp 的 intro 时间线调用）：
     *   'playing'    开场播放：仅 #skip-intro 显示；面板关闭；其余 chrome 隐藏
     *   'finalizing' 收尾：标题淡入；skip 隐藏；hint/corner/launcher/replay 仍隐藏
     *   'finale'     定格：标题 + hint/corner/launcher/replay 显示；面板保持收起
     * 可在 finishLoading() 之前调用；重复调用 / 非法值安全。
     */
    setIntroState,
    showToast,
  };
}
