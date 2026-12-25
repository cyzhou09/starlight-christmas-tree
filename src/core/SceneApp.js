/**
 * SceneApp — 总装：渲染器 / 相机 / 轨道控制 / 后期 / 世界 / 主循环
 * ---------------------------------------------------------------------------
 * 负责把下面几部分接在一起：
 *   · TreeSystem  树体光尘 + 流光花环 + 装饰球（自写 GLSL）
 *   · Atmosphere  雪花/暖尘（自写 GLSL）
 *   · Sky / Star / Ground  由 scene/ 下对应模块提供（自写 GLSL）
 *   · EffectComposer: RenderPass → UnrealBloomPass → OutputPass（ACES + sRGB）
 *   · ThemeAnimator 平滑换色，不改几何体
 *   · OrbitControls 拖动旋转、滚轮/双指缩放；树体自身缓慢自动旋转
 *   · 响应式尺寸、相机自动拟合、性能自适应
 *
 * 调试/QA 钩子由 main.js 挂到 window.__XMAS__（只读 getState）。
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { CONFIG } from '../config.js';
import { THEMES, DEFAULT_THEME } from '../themes.js';
import { ThemeAnimator } from './ThemeAnimator.js';
import { resolveQuality, PerformanceGovernor } from './Quality.js';
import { TreeSystem } from '../scene/TreeSystem.js';
import { Atmosphere } from '../scene/Atmosphere.js';
import { createStar } from '../scene/Star.js';
import { createSky } from '../scene/Sky.js';
import { createGround } from '../scene/Ground.js';
import { IntroEffects } from '../scene/IntroEffects.js';
import { createIntroLights } from '../scene/IntroLights.js';
import { ParticleGreeting } from '../scene/ParticleGreeting.js';
import { clamp, easeInOutCubic } from '../utils/random.js';

const smooth01 = (x) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

export class SceneApp {
  /**
   * @param {object} options
   * @param {HTMLCanvasElement} options.canvas
   * @param {object} [options.initial] 初始 UI 状态 { theme, density, autoRotate, rotateSpeed, twinkle, bloom, snow }
   * @param {() => void} [options.onContextLost]
   */
  constructor({ canvas, initial = {}, onContextLost = null } = {}) {
    if (!canvas) throw new Error('SceneApp: 缺少 canvas');
    this.canvas = canvas;
    this.initial = initial;
    this.onContextLost = onContextLost;

    this.ui = null;
    this.running = false;
    this.ready = false;
    this.disposed = false;
    this.adaptiveLevel = 0;
    this.bloomScale = 1;

    this._adaptiveDpr = 1;
    this._dpr = 1;
    this._pixelScale = 1200;
    this._elapsed = 0;
    this._realElapsed = 0;
    this._fps = 0;
    this._fpsFrames = 0;
    this._fpsTime = 0;
    this._densityTimer = null;
    this._resizeRaf = 0;
    this._resetTween = null;
    // ── 开场动画状态（时间线见 CONFIG.intro.timeline）────────────────────
    this._introElapsed = 0;
    this._introProgress = 0;
    this._layoutProgress = 0;
    this._finaleProgress = 0;
    this._introComplete = false;
    this._introStarted = false;
    this._introPlaying = false;
    this._introSkipped = false;
    this._introMode = 'loading';
    this._introPaused = false;
    this._uiIntroState = null;
    this._treeOffsetX = 0;
    this._introOrbit = 0;
    this._introGround = 0;
    this._starBurst = 0;
    this._starVisibility = 0;

    const search = new URLSearchParams(window.location.search);
    this._introParam = search.get('intro');
    this._prefersReducedMotion = (() => {
      try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      } catch {
        return false;
      }
    })();
    // `?intro=0` 直达 finale（QA 基线/不想看开场）；reduced-motion 也直接跳过；
    // `?intro=1` 可在 reduced-motion 下强制播放（便于 QA 单独验证开场）。
    this.skipIntroOnLoad = CONFIG.intro?.enabled === false
      || this._introParam === '0'
      || (this._introParam !== '1' && this._prefersReducedMotion);

    // ── 构建顺序：渲染器 → 画质 → 状态 → 场景/相机 → 后期 → 世界 → 交互
    this._initRenderer();
    this._initQuality();
    this._initState();
    this._initSceneAndCamera();
    this._initPost();
    this._initWorld();
    this._initAdaptive();
    this._bindEvents();
    this._resize({ refit: false });
    this._applyBloom();
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 初始化
   * ───────────────────────────────────────────────────────────────────── */
  _initRenderer() {
    // 让 Three 自己创建上下文；WebGL2 不可用时这里会抛错，由 main 捕获并显示提示。
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: false,
      stencil: false,
      depth: true,
      powerPreference: 'high-performance',
    });
    this.renderer.debug.checkShaderErrors = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = CONFIG.bloom.exposure;
    this.renderer.setClearColor(0x02030a, 1);

    // 读取真实 GPU 名称（用于把 SwiftShader/llvmpipe 等软件渲染环境自动降到低画质）
    this.rendererName = '';
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) this.rendererName = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    } catch { /* 某些浏览器隐藏 GPU 信息，忽略即可 */ }
  }

  _initQuality() {
    this.quality = resolveQuality({ rendererName: this.rendererName });
    this.tier = this.quality.tier;
    this.preset = CONFIG.quality[this.tier] || CONFIG.quality.high;
    this._baseDpr = Math.min(window.devicePixelRatio || 1, this.preset.pixelRatio);
    this.adaptiveEnabled = this.quality.adaptive;
  }

  _initState() {
    const init = this.initial || {};
    const urlTheme = new URLSearchParams(window.location.search).get('theme');
    const requestedTheme = init.theme || urlTheme;
    const themeId = THEMES[requestedTheme] ? requestedTheme : DEFAULT_THEME;

    const num = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

    this.state = {
      theme: themeId,
      density: clamp(num(init.density, CONFIG.density.default), CONFIG.density.min, CONFIG.density.max),
      autoRotate: typeof init.autoRotate === 'boolean' ? init.autoRotate : CONFIG.autoRotate.defaultEnabled,
      rotateSpeed: clamp(num(init.rotateSpeed, CONFIG.autoRotate.speedDefault), 0, 1),
      twinkle: clamp(num(init.twinkle, CONFIG.twinkle.strengthDefault), 0, 1),
      bloom: clamp(num(init.bloom, CONFIG.bloom.strengthDefault), 0, 1),
      snow: typeof init.snow === 'boolean' ? init.snow : CONFIG.snow.enabled,
    };

    this.themeAnimator = new ThemeAnimator(themeId, 2.6);
    document.documentElement.dataset.theme = themeId;
    this.baseParticleCount = this.preset.foliage + this.preset.garland + this.preset.ornaments;
  }

  _initSceneAndCamera() {
    this.scene = new THREE.Scene();

    const cam = CONFIG.camera;
    this.targetY = CONFIG.tree.baseY + CONFIG.tree.height * cam.targetYFactor;
    this.fitDistance = this._computeFitDistance(window.innerWidth / Math.max(1, window.innerHeight));
    this._defaultOffset = new THREE.Vector3(
      0,
      Math.sin(cam.elevation),
      Math.cos(cam.elevation),
    ).multiplyScalar(this.fitDistance);

    this.camera = new THREE.PerspectiveCamera(
      cam.fov,
      window.innerWidth / Math.max(1, window.innerHeight),
      cam.near,
      cam.far,
    );
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, this.targetY, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = cam.dampingFactor;
    this.controls.enablePan = false; // 保持树始终居中，不破坏构图
    this.controls.rotateSpeed = cam.rotateSpeed;
    this.controls.zoomSpeed = cam.zoomSpeed;
    this.controls.minPolarAngle = cam.minPolarAngle;
    this.controls.maxPolarAngle = cam.maxPolarAngle;
    this.controls.autoRotate = false; // 自动旋转作用在树本体上，而不是相机
    this.controls.update();
    this._applyControlLimits();

    this.camera.position.copy(this.controls.target).add(this._defaultOffset);
    this.controls.update();
  }

  _initPost() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(w, h),
      1.0,
      CONFIG.bloom.radius,
      CONFIG.bloom.threshold,
    );
    this.bloomPass.threshold = CONFIG.bloom.threshold;
    this.bloomPass.radius = CONFIG.bloom.radius;
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
  }

  _initWorld() {
    // 背景放到最底层；地面/树/雪/星按 renderOrder 与深度测试叠放。
    this.sky = createSky();
    this.scene.add(this.sky.mesh);

    this.ground = createGround();
    this.scene.add(this.ground.mesh);
    this._baseGroundIntensity = this.ground.uniforms.uIntensity.value;

    this.tree = new TreeSystem({
      palette: this.themeAnimator.palette,
      tier: this.tier,
      density: this.state.density,
    });
    this.scene.add(this.tree.group);

    this.atmosphere = new Atmosphere({
      tier: this.tier,
      palette: this.themeAnimator.palette,
      enabled: this.state.snow,
    });
    this.scene.add(this.atmosphere.group);

    this.star = createStar();
    this.scene.add(this.star.mesh);

    this.introEffects = new IntroEffects({ tier: this.tier });
    this.scene.add(this.introEffects.group);

    // 中心光核 / 地面光池 / 全屏闪屏（天光层，由 IntroLights.js 提供）。
    this.introLights = createIntroLights();
    this.scene.add(this.introLights.group);

    this.greeting = new ParticleGreeting();
    this.scene.add(this.greeting.group);

    this.tree.setTwinkle(this.state.twinkle * CONFIG.twinkle.strengthMax);
    this.atmosphere.setTwinkle(this.state.twinkle * CONFIG.twinkle.strengthMax);
  }

  _initAdaptive() {
    this.adaptive = new PerformanceGovernor({
      enabled: this.quality.adaptive,
      onDowngrade: (level, fps) => this._handleAdaptiveDowngrade(level, fps),
    });
  }

  _bindEvents() {
    // 窗口尺寸变化：rAF 节流，重新适配 canvas、composer、相机取景与点精灵像素比例。
    this._onWindowResize = () => {
      if (this._resizeRaf || this.disposed) return;
      this._resizeRaf = requestAnimationFrame(() => {
        this._resizeRaf = 0;
        if (!this.disposed) this._resize({ refit: true });
      });
    };
    window.addEventListener('resize', this._onWindowResize, { passive: true });

    // 用户一旦开始拖动/缩放，就取消正在进行的“复位视角”补间。
    this._onCanvasInteract = () => {
      if (!this._resetTween) return;
      this._resetTween = null;
      this.controls.enabled = true;
      this.controls.update();
    };
    this.canvas.addEventListener('pointerdown', this._onCanvasInteract, { passive: true });
    this.canvas.addEventListener('wheel', this._onCanvasInteract, { passive: true });

    // WebGL 上下文丢失：暂停循环，通知 main 显示错误层（避免无限黑屏）。
    this._onContextLost = (event) => {
      event.preventDefault();
      this.pause();
      this.onContextLost?.();
    };
    this.canvas.addEventListener('webglcontextlost', this._onContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', () => {
      window.location.reload();
    }, false);

    this._clock = new THREE.Clock(false);
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 相机拟合 / 尺寸
   * ───────────────────────────────────────────────────────────────────── */
  _computeFitDistance(aspect) {
    const cam = CONFIG.camera;
    const halfTan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const safeAspect = Math.max(0.1, aspect);
    const distForHeight = cam.fitHeight / (2 * halfTan);
    // 竖屏时高度不是限制，宽度（树宽 + 两侧留白）才是：用额外安全系数保证完整入画。
    const distForWidth = cam.fitWidth / (2 * halfTan * safeAspect);
    return Math.max(distForHeight, distForWidth);
  }

  _applyControlLimits() {
    const cam = CONFIG.camera;
    this.controls.minDistance = this.fitDistance * cam.zoomMinFactor;
    this.controls.maxDistance = this.fitDistance * cam.zoomMaxFactor;
  }

  _getDpr() {
    return Math.max(0.55, this._baseDpr * this._adaptiveDpr);
  }

  _resize({ refit = true } = {}) {
    if (this.disposed) return;
    const w = Math.max(1, window.innerWidth || 1);
    const h = Math.max(1, window.innerHeight || 1);
    this.viewW = w;
    this.viewH = h;

    // 像素比上限：preset.pixelRatio 与设备 DPR 取小；自适应降档时再乘系数。
    this._dpr = this._getDpr();
    this.renderer.setPixelRatio(this._dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this._dpr);
    this.composer.setSize(w, h);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    const oldFit = this.fitDistance;
    const newFit = this._computeFitDistance(w / h);

    if (refit && oldFit > 0 && this.controls) {
      // 保留用户当前的缩放比例与观察方向；只根据新的窗口比例重新拟合默认距离。
      const offset = this.camera.position.clone().sub(this.controls.target);
      const currentDistance = offset.length();
      const zoomRatio = currentDistance > 0 ? currentDistance / oldFit : 1;
      const direction = offset.lengthSq() > 0 ? offset.clone().normalize() : new THREE.Vector3(0, 0, 1);

      this.fitDistance = newFit;
      this._defaultOffset.set(
        0,
        Math.sin(CONFIG.camera.elevation),
        Math.cos(CONFIG.camera.elevation),
      ).multiplyScalar(newFit);
      this._applyControlLimits();

      if (this._resetTween) {
        // 正在复位时改变窗口大小：直接落到新的默认视角。
        this._resetTween = null;
        this.controls.enabled = true;
        this.controls.target.set(0, this.targetY, 0);
        this.camera.position.copy(this.controls.target).add(this._defaultOffset);
        this.camera.lookAt(this.controls.target);
        this.controls.update();
      } else {
        const clamped = clamp(
          newFit * zoomRatio,
          newFit * CONFIG.camera.zoomMinFactor,
          newFit * CONFIG.camera.zoomMaxFactor,
        );
        this.camera.position.copy(this.controls.target).addScaledVector(direction, clamped);
        this.controls.update();
      }
    } else {
      this.fitDistance = newFit;
      this._defaultOffset.set(
        0,
        Math.sin(CONFIG.camera.elevation),
        Math.cos(CONFIG.camera.elevation),
      ).multiplyScalar(newFit);
      if (this.controls) this._applyControlLimits();
    }

    // 点精灵以物理像素为单位：uPixelScale = 绘制缓冲高度 / (2 * tan(fov/2))
    const bufferSize = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this._pixelScale = bufferSize.y / (2 * Math.tan(THREE.MathUtils.degToRad(CONFIG.camera.fov / 2)));
    this._updateViewUniforms();
  }

  _updateViewUniforms() {
    if (!this.tree || !this.atmosphere || !this.camera || !this.controls) return;
    const distance = this.camera.position.distanceTo(this.controls.target) || this.fitDistance;
    const depthNear = distance * CONFIG.camera.depthNearFactor;
    const depthFar = distance * CONFIG.camera.depthFarFactor;
    const view = { pixelScale: this._pixelScale, depthNear, depthFar };
    this.tree.setViewUniforms(view);
    this.atmosphere.setViewUniforms(view);
  }

  /* ─────────────────────────────────────────────────────────────────────
   * UI 回调
   * ───────────────────────────────────────────────────────────────────── */
  attachUI(ui) {
    this.ui = ui;
    this.ui?.setParticleCount?.(this.tree.particleCount);
    this.ui?.setQuality?.(this.tier);
  }

  /** 供 main 初始化 UI 的初始状态（与 SceneApp 内部实际状态一致）。 */
  getUIState() {
    return {
      theme: this.state.theme,
      density: this.state.density,
      autoRotate: this.state.autoRotate,
      rotateSpeed: this.state.rotateSpeed,
      twinkle: this.state.twinkle,
      bloom: this.state.bloom,
      snow: this.state.snow,
    };
  }

  setDensity(value) {
    const next = clamp(Number(value), CONFIG.density.min, CONFIG.density.max);
    if (!Number.isFinite(next)) return;
    this.state.density = next;

    // 拖动滑杆时避免每个 input 都重建 2 万+ 粒子：80ms 防抖后再重建。
    if (this._densityTimer) clearTimeout(this._densityTimer);
    this._densityTimer = setTimeout(() => {
      this._densityTimer = null;
      this._rebuildTree();
    }, 80);
  }

  _rebuildTree() {
    if (this.disposed || !this.tree) return;
    try {
      this.tree.density = this.state.density;
      this.tree.rebuild();
      this.tree.setPalette(this.themeAnimator.palette);
      this.ui?.setParticleCount?.(this.tree.particleCount);
    } catch (error) {
      console.error('[SceneApp] 重建粒子失败', error);
    }
  }

  setAutoRotate(enabled) {
    this.state.autoRotate = Boolean(enabled);
  }

  setRotateSpeed(value) {
    this.state.rotateSpeed = clamp(Number(value), 0, 1);
  }

  setTwinkle(value) {
    this.state.twinkle = clamp(Number(value), 0, 1);
    const strength = this.state.twinkle * CONFIG.twinkle.strengthMax;
    this.tree?.setTwinkle(strength);
    this.atmosphere?.setTwinkle(strength);
  }

  setBloom(value) {
    this.state.bloom = clamp(Number(value), 0, 1);
    this._applyBloom();
  }

  _applyBloom() {
    if (!this.bloomPass) return;
    // 面板显示 0–100%，这里用幂曲线映射到 bloom strength：默认 50% ≈ 0.56（柔和），
    // 拉到 100% 才到上限 1.95（浓郁），避免默认状态就过曝。
    const eased = Math.pow(clamp(this.state.bloom, 0, 1), CONFIG.bloom.curve ?? 1.8);
    this.bloomPass.strength = eased * CONFIG.bloom.strengthMax * this.bloomScale;
  }

  setTheme(themeId) {
    if (!THEMES[themeId]) return false;
    this.state.theme = themeId;
    this.themeAnimator.setTheme(themeId);
    document.documentElement.dataset.theme = themeId;
    return true;
  }

  setSnow(enabled) {
    this.state.snow = Boolean(enabled);
    this.atmosphere?.setEnabled(this.state.snow);
  }

  resetView() {
    if (!this.controls || !this.camera) return;
    if (this._resetTween) {
      // 重复点击：从头开始，目标不变。
      this._resetTween = null;
    }
    const endTarget = new THREE.Vector3(0, this.targetY, 0);
    const endPos = endTarget.clone().add(this._defaultOffset);
    this._resetTween = {
      // 用 wall-clock 计时而不是被截断的 dt：低帧率设备上也能在 ~0.85 秒内完成复位，
      // 不会因为 dt 被钳制到 0.05 而变成慢动作（这个坑在 SwiftShader 验收时真实踩到过）。
      startTime: performance.now(),
      duration: CONFIG.camera.resetDuration,
      startPos: this.camera.position.clone(),
      startTarget: this.controls.target.clone(),
      endPos,
      endTarget,
    };
    this.controls.enabled = false;
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 自动性能守护
   * ───────────────────────────────────────────────────────────────────── */
  _handleAdaptiveDowngrade(level, fps) {
    this.adaptiveLevel = level;
    if (level === 1) {
      // 降渲染分辨率（约 82%）
      this._adaptiveDpr = 0.82;
      this._resize({ refit: false });
    } else if (level === 2) {
      // 关闭雪/浮尘，并压低 bloom 强度
      this._adaptiveDpr = 0.82;
      this.bloomScale = 0.55;
      this._applyBloom();
      this.atmosphere?.setEnabled(false);
      this._resize({ refit: false });
    } else {
      // 最后手段：减少树体与花环绘制数量（保留装饰球与星）
      this._adaptiveDpr = 0.72;
      this.tree?.setAdaptiveFraction(0.74);
      this._resize({ refit: false });
    }
    this.ui?.setQuality?.('low');
    this.ui?.showToast?.('已自动切换轻量渲染，保持画面流畅');
    console.info(`[adaptive] 降档 level ${level} (fps ${fps.toFixed(1)})`);
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 主循环
   * ───────────────────────────────────────────────────────────────────── */
  start() {
    if (this.running || this.disposed) return;
    this.running = true;
    this._clock.start();
    this.renderer.setAnimationLoop(this._tick);
  }

  pause() {
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }

  /* ─────────────────────────────────────────────────────────────────────
   * 开场动画：真实时间时间线 + 状态迁移
   *   playing(0–14.0s) → finalizing(14.0–16.4s) → finale(16.4s+，定格)
   *   loader 完全隐藏后才由 main 调用 startIntro() 开始计时，保证第一帧星轨完整可见。
   * ───────────────────────────────────────────────────────────────────── */
  _phase(t, window) {
    return clamp((t - window[0]) / Math.max(0.0001, window[1] - window[0]), 0, 1);
  }

  _setIntroUI(state) {
    if (this._uiIntroState === state) return;
    this._uiIntroState = state;
    if (typeof this.ui?.setIntroState === 'function') {
      this.ui.setIntroState(state);
    } else {
      // UI 尚未接入 setIntroState 时的降级：至少保证 body 的 CSS 状态正确。
      document.body.classList.toggle('is-intro-playing', state === 'playing');
      document.body.classList.toggle('is-finalizing', state === 'finalizing');
      document.body.classList.toggle('is-finale', state === 'finale');
    }
  }

  _resetIntroSceneForReplay() {
    this._introComplete = false;
    this._introPlaying = false;
    this._introSkipped = false;
    this._introMode = 'playing';
    this._uiIntroState = null;
    this._treeOffsetX = 0;
    this.tree.group.rotation.y = 0;
    this.tree.group.position.x = 0;
    this.star.mesh.position.x = 0;
    this.ground.mesh.position.x = 0;
    this.introEffects.group.position.x = 0;
    if (this.introLights) this.introLights.group.position.x = 0;
  }

  /**
   * 把开场时间线在 t 秒时的全部视觉状态写入场景。
   * @param {number} t 开场时间（秒）
   * @param {object} [palette] 当前主题色板
   */
  _applyIntroFrame(t, palette = this.themeAnimator.palette) {
    const tl = CONFIG.intro.timeline;
    const layoutCfg = CONFIG.intro.layout;
    const seconds = clamp(Number(t) || 0, 0, tl.total);

    const orbit = this._phase(seconds, tl.orbit);
    const ground = this._phase(seconds, tl.ground);
    const ascent = this._phase(seconds, tl.ascent);
    const wave = this._phase(seconds, tl.wave);
    const gather = this._phase(seconds, tl.gather);
    const starIn = this._phase(seconds, tl.starIn);
    const burst = this._phase(seconds, [tl.burst.start, tl.burst.start + tl.burst.duration]);
    const layout = this._phase(seconds, tl.layout);
    const gatherEase = smooth01(gather);
    const layoutEase = smooth01(layout);
    const starVisibility = smooth01(starIn);

    // 爆闪包络：峰值出现在 burst.peak（约 7.9s），随后快速退场。
    const burstDelta = (burst - (tl.burst.peak ?? 0.38)) / 0.23;
    const starBurst = Math.exp(-burstDelta * burstDelta);

    this._introProgress = gather;
    this._layoutProgress = layout;
    this._finaleProgress = layout;
    this._introOrbit = orbit;
    this._introGround = ground;
    this._starBurst = starBurst;
    this._starVisibility = starVisibility;

    // 树体：从种子位置螺旋收束；下层先到、上层后到。
    this.tree.setGatherProgress(gatherEase);

    // 落款：宽屏时树向右移，地面光池/粒子环/雾光与树一起移动；窄屏保持居中。
    const aspect = this.viewW / Math.max(1, this.viewH);
    const wide = aspect >= layoutCfg.wideAspect;
    const offsetX = (wide ? layoutCfg.wideShiftX : 0) * layoutEase;
    this._treeOffsetX = offsetX;
    this.tree.group.position.x = offsetX;
    this.star.mesh.position.x = offsetX;
    this.ground.mesh.position.x = offsetX;
    this.introEffects.group.position.x = offsetX;
    if (this.introLights) this.introLights.group.position.x = offsetX;
    this.greeting.setLayout(aspect, this.targetY, layoutEase);

    // 原有地面雾光随地面阶段抬升；光池/粒子环由 IntroLights / IntroEffects 提供。
    const groundEase = smooth01(ground);
    this.ground.uniforms.uIntensity.value = this._baseGroundIntensity * (0.14 + 0.86 * groundEase);

    const phases = { orbit, ground, ascent, wave, burst };
    this.introEffects.update(this._elapsed, phases, palette, this._pixelScale);
    this.introLights?.update(this._elapsed, this.camera, palette, { orbit, ground, burst });

    // 树顶星与粒子祝福语：与时间线同源，保证「树成 → 星亮 → 爆闪 → 落款」的因果顺序。
    this.star.update(this._elapsed, this.camera, palette, starBurst, starVisibility);
    this.greeting.update(this._elapsed, this.camera, palette, this._pixelScale);

    // 状态迁移：playing → finalizing（落款开始）→ finale（落款完成）。
    const desiredMode = layout >= 1 ? 'finale' : (layout > 0 ? 'finalizing' : 'playing');
    if (layout >= 1) {
      this._introComplete = true;
      this._introPlaying = false;
    }
    this._introMode = desiredMode;
    if (this.ready) this._setIntroUI(desiredMode);
  }

  /** 准备开场初始状态（不开始计时；等 loader 隐藏后由 main 调用 startIntro）。 */
  _prepareOpening() {
    const tl = CONFIG.intro.timeline;
    this._introStarted = false;
    this._introPaused = false;
    this._introElapsed = 0;
    this._resetIntroSceneForReplay();

    if (this.skipIntroOnLoad) {
      // ?intro=0 / prefers-reduced-motion：直达 finale（标题、祝福语、右侧树）。
      this._introStarted = true;
      this._introElapsed = tl.total;
      this._introSkipped = true;
      this._introComplete = true;
      this._introMode = 'finale';
      this._applyIntroFrame(tl.total);
      this._setIntroUI('finale');
      return;
    }

    this._introMode = 'playing';
    this._applyIntroFrame(0);
    this._setIntroUI('playing');
  }

  setReady(ready = true) {
    this.ready = Boolean(ready);
    if (this.ready && this._uiIntroState === null) {
      this._prepareOpening();
    }
  }

  /** loader 完全隐藏后由 main 调用；开始真实播放（intro=0 / reduced-motion 时为 no-op）。 */
  startIntro() {
    if (this.skipIntroOnLoad || this._introPlaying || this._introStarted) return;
    this._introStarted = true;
    this._introPlaying = true;
    this._introPaused = false;
    this._introMode = 'playing';
    this._setIntroUI('playing');
  }

  /** 重播整段开场：把时间线、布局、树、星、面板状态都归零。 */
  replayIntro() {
    this.resetView();
    this._resetIntroSceneForReplay();
    this._introStarted = true;
    this._introPlaying = true;
    this._introPaused = false;
    this._introSkipped = false;
    this._introElapsed = 0;
    this._introMode = 'playing';
    this._applyIntroFrame(0);
    this._setIntroUI('playing');
  }

  /** 跳过开场：立即落到 finale（标题、祝福语、右侧树、地面光池/光环、launcher/replay 就位）。 */
  skipIntro() {
    if (!this.ready) return;
    const tl = CONFIG.intro.timeline;
    this._introStarted = true;
    this._introPlaying = false;
    this._introPaused = false;
    this._introSkipped = true;
    this._introComplete = true;
    this._introElapsed = tl.total;
    this._introMode = 'finale';
    this._uiIntroState = null;
    this._applyIntroFrame(tl.total);
    this._setIntroUI('finale');
  }

  /**
   * QA/调试用：把开场定格到 t 秒（默认暂停），便于逐帧比对关键时间点；
   * 真实播放计时不受影响。`resumeIntro()` 继续播放。
   */
  seekIntro(seconds, paused = true) {
    if (!this.ready) return false;
    const tl = CONFIG.intro.timeline;
    const t = clamp(Number(seconds) || 0, 0, tl.total);
    this._introStarted = true;
    this._introPaused = Boolean(paused);
    this._introSkipped = false;
    this._introComplete = false;
    this._introElapsed = t;
    this._introPlaying = !this._introPaused && t < tl.total;
    this._introMode = t >= tl.layout[1] ? 'finale' : t > tl.layout[0] ? 'finalizing' : 'playing';
    this._applyIntroFrame(t);
    return true;
  }

  /** 继续播放被 seekIntro 暂停的开场。 */
  resumeIntro() {
    if (!this.ready) return;
    const tl = CONFIG.intro.timeline;
    this._introPaused = false;
    if (this._introElapsed >= tl.total) {
      this._introPlaying = false;
      this._applyIntroFrame(tl.total);
      return;
    }
    this._introStarted = true;
    if (!this._introComplete) this._introPlaying = true;
    this._applyIntroFrame(this._introElapsed);
  }

  _tick = () => {
    if (!this.running || this.disposed) return;

    const rawDt = this._clock.getDelta();
    const dt = clamp(rawDt, 0, 0.05);
    this._elapsed += dt;
    this._realElapsed += Math.min(rawDt, 0.25);

    // 开场计时：按真实时间推进（低帧率设备上也不会被 0.05 的 dt 钳成慢动作）。
    // loader 淡出前 _introStarted=false，不消耗开场时间；startIntro() 后开始。
    const introTimeline = CONFIG.intro.timeline;
    if (this._introStarted && !this._introPaused && this._introElapsed < introTimeline.total) {
      this._introElapsed = Math.min(introTimeline.total, this._introElapsed + Math.min(rawDt, 0.25));
    }

    // 树体缓慢自转（作用在树本体，背景保持稳定；用户拖动时相机独立环绕）
    if (this.state.autoRotate) {
      this.tree.group.rotation.y += CONFIG.autoRotate.speedMax * this.state.rotateSpeed * dt;
    }

    // 复位视角补间（真实时间计时，低帧率下也在固定 0.85s 内完成）
    if (this._resetTween) {
      const tween = this._resetTween;
      const elapsedSeconds = (performance.now() - tween.startTime) / 1000;
      const k = easeInOutCubic(clamp(elapsedSeconds / tween.duration, 0, 1));
      this.camera.position.lerpVectors(tween.startPos, tween.endPos, k);
      this.controls.target.lerpVectors(tween.startTarget, tween.endTarget, k);
      this.camera.lookAt(this.controls.target);
      if (elapsedSeconds >= tween.duration) {
        this.camera.position.copy(tween.endPos);
        this.controls.target.copy(tween.endTarget);
        this._resetTween = null;
        this.controls.enabled = true;
        this.controls.update();
      }
    } else {
      this.controls.update();
    }

    // 主题色插值 + 写入所有材质
    this.themeAnimator.update(dt);
    const palette = this.themeAnimator.palette;
    this.tree.setPalette(palette);
    this.atmosphere.setPalette(palette);

    // 相机距离 → 纵深衰减 / 点精灵透视比例
    const camDistance = this.camera.position.distanceTo(this.controls.target);
    const view = {
      pixelScale: this._pixelScale,
      depthNear: camDistance * CONFIG.camera.depthNearFactor,
      depthFar: camDistance * CONFIG.camera.depthFarFactor,
    };
    this.tree.setViewUniforms(view);
    this.atmosphere.setViewUniforms(view);

    // 时间驱动
    this.tree.update(this._elapsed);
    this.atmosphere.update(this._elapsed);
    this.sky.update(this._elapsed, this.camera, palette);
    this.ground.update(this._elapsed, this.camera, palette);

    // 开场时间线：写入树收束 / 星轨 / 光池 / 光柱 / 旋涡 / 爆闪 / 落款位置 / 星与祝福语。
    this._applyIntroFrame(this._introElapsed, palette);

    this.composer.render();

    // FPS 统计（用于调试/QA）
    if (rawDt > 0 && rawDt < 0.5) {
      this._fpsFrames += 1;
      this._fpsTime += rawDt;
      if (this._fpsTime >= 0.5) {
        this._fps = this._fpsFrames / this._fpsTime;
        this._fpsFrames = 0;
        this._fpsTime = 0;
      }
    }

    // 自适应降档（可在 URL 用 adaptive=0 关闭）
    this.adaptive?.sample(rawDt, this._realElapsed);
  };

  /* ─────────────────────────────────────────────────────────────────────
   * 调试/QA 状态
   * ───────────────────────────────────────────────────────────────────── */
  getState() {
    const counts = this.tree?.counts || {};
    return {
      ready: this.ready,
      theme: this.themeAnimator?.themeId || this.state.theme,
      autoRotate: this.state.autoRotate,
      rotateSpeed: this.state.rotateSpeed,
      twinkle: this.state.twinkle,
      bloom: this.state.bloom,
      density: this.state.density,
      snow: this.state.snow,
      snowVisible: Boolean(this.atmosphere?.group.visible),
      tier: this.tier,
      quality: this.tier,
      qualityReason: this.quality.reason,
      qualityRequested: this.quality.requested,
      adaptive: this.quality.adaptive,
      adaptiveLevel: this.adaptiveLevel,
      particleCount: this.tree?.particleCount ?? 0,
      counts: { ...counts, snow: this.atmosphere?.count ?? 0 },
      treeRotation: this.tree?.group.rotation.y ?? 0,
      introElapsed: this._introElapsed,
      introProgress: this._introProgress,
      finaleProgress: this._finaleProgress,
      introComplete: this._introComplete,
      introPlaying: this._introPlaying,
      introPaused: this._introPaused,
      introSkipped: this._introSkipped,
      introMode: this._introMode,
      layoutProgress: this._layoutProgress,
      treeOffsetX: this._treeOffsetX,
      greetingProgress: this.greeting?.progress ?? 0,
      cameraDistance: this.camera && this.controls ? this.camera.position.distanceTo(this.controls.target) : 0,
      fps: Math.round(this._fps * 10) / 10,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.pause();
    if (this._densityTimer) clearTimeout(this._densityTimer);
    if (this._resizeRaf) cancelAnimationFrame(this._resizeRaf);
    window.removeEventListener('resize', this._onWindowResize);
    this.canvas.removeEventListener('pointerdown', this._onCanvasInteract);
    this.canvas.removeEventListener('wheel', this._onCanvasInteract);
    this.canvas.removeEventListener('webglcontextlost', this._onContextLost);
    this.controls?.dispose();
    this.tree?.dispose();
    this.atmosphere?.dispose();
    this.star?.dispose();
    this.introEffects?.dispose();
    this.introLights?.dispose?.();
    this.greeting?.dispose();
    this.sky?.dispose();
    this.ground?.dispose();
    try { this.composer?.dispose?.(); } catch { /* 忽略 */ }
    this.renderer?.dispose();
  }
}
