#!/usr/bin/env node
/**
 * 星光粒子圣诞树 · 无头 Chrome QA harness（零 npm 依赖）
 * ===========================================================================
 * 运行（Node 22+，内置 WebSocket；推荐 Node 24）：
 *
 *   node tests/browser-qa.mjs                        # 一键全量：static + desktop + mobile + low + auto
 *   node tests/browser-qa.mjs --only mobile          # 只跑某段（desktop / mobile / low / auto / static，可逗号分隔）
 *   node tests/browser-qa.mjs --only mobile,low      # 多段
 *   node tests/browser-qa.mjs --only desktop --stable 2500
 *   BASE_URL=http://127.0.0.1:8000/ node tests/browser-qa.mjs --only desktop
 *   node tests/browser-qa.mjs --chrome "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
 *
 * 选项：
 *   --base <url>        等价于 BASE_URL；不提供则用空闲端口启动 `node serve.mjs --port <free>`
 *   --chrome <path>     等价于 CHROME_PATH
 *   --only <list>       只跑指定段（默认全部）
 *   --stable <ms>       就绪后的稳定等待（默认 1600）
 *   --hard-timeout <ms> 总硬超时（默认 900000 = 15 分钟；含 intro 段与 SwiftShader 低帧率余量）
 *   --no-static         不跑静态检查
 *   --verbose           打印更多诊断
 *
 * 产物（qa/）：
 *   desktop-golden.png / desktop-ice.png / desktop-classic.png / desktop-aurora.png   （1440×900）
 *   mobile-golden.png / mobile-panel.png                                              （390×844）
 *   low-quality.png                                                                    （1440×900）
 *   另附 resize-1100x700.png / default-auto.png / desktop-panel-closed.png 作为证据
 *   qa-report.json（检查项、错误、状态、截图、P0/P1/P2 issues）、static-report.json
 *   注：分段运行（--only ...）写 qa/qa-report-<sections>.json，不覆盖正式 qa-report.json。
 *
 * 设计：
 *   - 自带 CDP 客户端（send / 事件 / console / pageerror / 网络失败 / 请求列表）。
 *   - 图片分析用内置 PNG 解码（zlib）做非全黑、暖金占比、中心集中度、主题间像素 diff。
 *   - 交互：按钮/开关/主题用真实鼠标/触摸事件（Input.dispatchMouseEvent / dispatchTouchEvent）；
 *     滑杆用原生 setter + input/change 事件（与真实拖拽触发的 DOM 事件一致，且不受自定义样式影响）。
 *   - 每个检查带 severity（P0/P1/P2）与 blocking：P0/P1 失败 → 退出码 1；P2/可选 → 仅记录。
 *   - 人工目检问题写在 qa/manual-issues.json，脚本会自动并入 qa-report.json 的 issues。
 *
 * 本脚本只写 tests/ 与 qa/，不修改任何应用文件。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import net from 'node:net';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const QA_DIR = join(ROOT, 'qa');
const MANUAL_ISSUES_PATH = join(QA_DIR, 'manual-issues.json');
const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
const safeName = (value) => (value instanceof Error ? value.message : String(value));

if (typeof WebSocket !== 'function') {
  console.error('本 QA harness 使用 Node 22+ 内置 WebSocket，请使用 Node 22 或更新版本（当前 ' + process.version + '）。');
  process.exit(1);
}

/* ═════════════════════════════════════════════════════════════════════════
 * 参数
 * ═════════════════════════════════════════════════════════════════════════ */
const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(`--${name}`);
const argValue = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--') ? argv[index + 1] : fallback;
};
const ALL_SECTIONS = ['static', 'intro', 'desktop', 'mobile', 'low', 'auto'];
const onlyArg = argValue('only', '');
const selected = new Set(onlyArg
  ? onlyArg.split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
  : ALL_SECTIONS);
const unknownSections = [...selected].filter((s) => !ALL_SECTIONS.includes(s));
if (unknownSections.length) {
  console.error(`未知的 --only 段：${unknownSections.join(', ')}（可选：${ALL_SECTIONS.join(' / ')}）`);
  process.exit(2);
}
if (!selected.size) { for (const s of ALL_SECTIONS) selected.add(s); }
// 只有“全量”（默认，或显式选中全部段且未用 --only）才写 qa/qa-report.json；
// 分段调试写 qa/qa-report-<sections>.json，避免覆盖正式全量报告（尤其 --only static）。
const IS_FULL_RUN = !onlyArg || ALL_SECTIONS.every((s) => selected.has(s));
const REPORT_FILE = IS_FULL_RUN ? 'qa-report.json' : `qa-report-${[...selected].sort().join('-')}.json`;
const REPORT_PATH = join(QA_DIR, REPORT_FILE);
const STABLE_MS = Math.max(0, Number(argValue('stable', '1600')) || 1600);
const READY_TIMEOUT = Number(argValue('ready-timeout', '90000')) || 90000;
const HARD_TIMEOUT_MS = Math.max(60000, Number(argValue('hard-timeout', '900000')) || 900000);
const VERBOSE = hasFlag('verbose');
const RUN_STATIC = selected.has('static') && !hasFlag('no-static');
const THEME_ORDER = ['golden', 'ice', 'classic', 'aurora'];
const THEME_SHOT = { golden: 'desktop-golden.png', ice: 'desktop-ice.png', classic: 'desktop-classic.png', aurora: 'desktop-aurora.png' };
const REQUIRED_DOM_IDS = [
  'density', 'auto-rotate', 'rotate-speed', 'twinkle', 'bloom', 'snow',
  'themes', 'reset-view', 'panel', 'panel-launcher', 'panel-close', 'loader', 'scene-canvas',
  'skip-intro', 'replay-intro',
];
// 开场关键帧：时间 (秒) → 截图文件（1280×720，16:9 对齐参考视频）。新时间线 total 12.4s（layout 9.0–11.4，11.4s finale）；16 张 seek 定格 + 12.0s 自然 settled finale。
const INTRO_TARGETS = [
  { key: '01', t: 0.5, phase: 'orbit', name: 'intro-01-0.5s-orbit.png' },
  { key: '02', t: 1.0, phase: 'orbit', name: 'intro-02-1.0s-orbit.png' },
  { key: '03', t: 1.6, phase: 'ground', name: 'intro-03-1.6s-ground.png' },
  { key: '04', t: 2.2, phase: 'ascent', name: 'intro-04-2.2s-ascent.png' },
  { key: '05', t: 2.8, phase: 'ascent', name: 'intro-05-2.8s-ascent.png' },
  { key: '06', t: 3.4, phase: 'vortex', name: 'intro-06-3.4s-vortex.png' },
  { key: '07', t: 4.2, phase: 'vortex', name: 'intro-07-4.2s-vortex.png' },
  { key: '08', t: 4.8, phase: 'vortex', name: 'intro-08-4.8s-vortex.png' },
  { key: '09', t: 5.6, phase: 'tree', name: 'intro-09-5.6s-tree.png' },
  { key: '10', t: 6.4, phase: 'tree', name: 'intro-10-6.4s-tree.png' },
  { key: '11', t: 7.2, phase: 'tree', name: 'intro-11-7.2s-tree.png' },
  { key: '12', t: 7.85, phase: 'burst', name: 'intro-12-7.85s-burst.png' },
  { key: '13', t: 8.4, phase: 'after-burst', name: 'intro-13-8.4s-after-burst.png' },
  { key: '14', t: 9.8, phase: 'layout', name: 'intro-14-9.8s-layout.png' },
  { key: '15', t: 10.6, phase: 'layout', name: 'intro-15-10.6s-layout.png' },
  { key: '16', t: 11.8, phase: 'finale', name: 'intro-16-11.8s-finale.png' },
  { key: '17', t: 12.0, phase: 'finale', name: 'intro-17-12.0s-finale.png' },
];
const INTRO_REQUIRED_SHOTS = INTRO_TARGETS.map((item) => [item.name, 1280, 720, 'P1']);
const REQUIRED_SHOTS = {
  desktop: [
    ['desktop-hero.png', 1440, 900, 'P1'],
    ['desktop-golden.png', 1440, 900, 'P1'], ['desktop-ice.png', 1440, 900, 'P1'],
    ['desktop-classic.png', 1440, 900, 'P1'], ['desktop-aurora.png', 1440, 900, 'P1'],
    ['desktop-density-40.png', 1440, 900, 'P2'], ['desktop-density-140.png', 1440, 900, 'P2'],
    ['desktop-panel-closed.png', 1440, 900, 'P2'],
    ['resize-1100x700.png', 1100, 700, 'P1'], ['desktop-1920x1080.png', 1920, 1080, 'P1'],
  ],
  mobile: [['mobile-golden.png', 390, 844, 'P1'], ['mobile-panel.png', 390, 844, 'P1']],
  low: [['low-quality.png', 1440, 900, 'P1']],
  auto: [['default-auto.png', 1440, 900, 'P1']],
  intro: [
    ...INTRO_REQUIRED_SHOTS,
    ['mobile-intro-01-playing.png', 390, 844, 'P1'],
    ['mobile-intro-02-finale.png', 390, 844, 'P1'],
    ['intro-reduced-motion.png', 1440, 900, 'P1'],
  ],
};
const HARD_TIMEOUT_LABEL = `${Math.round(HARD_TIMEOUT_MS / 1000)}s`;

/* ═════════════════════════════════════════════════════════════════════════
 * 页面内表达式（保持为纯 ES5 风格，避免依赖构建）
 * ═════════════════════════════════════════════════════════════════════════ */
const READY_EXPR = `(() => {
  try {
    const s = window.__XMAS__ && window.__XMAS__.getState ? window.__XMAS__.getState() : null;
    if (!s || s.ready !== true) return false;
    const c = document.querySelector('#scene-canvas');
    if (!c) return false;
    const cr = c.getBoundingClientRect();
    if (!(cr.width > 0 && cr.height > 0)) return false;
    const l = document.querySelector('#loader');
    if (l) {
      const cs = getComputedStyle(l);
      const r = l.getBoundingClientRect();
      const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05 && r.width > 0 && r.height > 0;
      if (visible) return false;
    }
    return true;
  } catch (e) { return false; }
})()`;

const STATE_EXPR = `(() => {
  try {
    const s = window.__XMAS__ && window.__XMAS__.getState ? window.__XMAS__.getState() : null;
    return s ? JSON.parse(JSON.stringify(s)) : null;
  } catch (e) { return { __stateError: String(e && e.message || e) }; }
})()`;

const PANEL_EXPR = `(() => {
  const p = document.querySelector('#panel');
  const vw = innerWidth, vh = innerHeight;
  const launcher = document.querySelector('#panel-launcher');
  const lr = launcher ? launcher.getBoundingClientRect() : null;
  const lcs = launcher ? getComputedStyle(launcher) : null;
  const launcherVisible = !!launcher && !!lcs && lcs.display !== 'none' && lcs.visibility !== 'hidden' && parseFloat(lcs.opacity || '1') > 0.05 && lr.width > 0 && lr.height > 0 && lr.right > 0 && lr.bottom > 0 && lr.left < vw && lr.top < vh;
  const launcherRect = lr ? { x: Math.round(lr.left), y: Math.round(lr.top), w: Math.round(lr.width), h: Math.round(lr.height) } : null;
  if (!p) return { exists: false, visible: false, ratio: 0, open: false, collapsed: true, launcherVisible, launcherRect };
  const cs = getComputedStyle(p);
  const r = p.getBoundingClientRect();
  const ix = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
  const iy = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
  const area = Math.max(1, r.width * r.height);
  const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05 && r.width > 0 && r.height > 0;
  const ratio = visible ? (ix * iy) / area : 0;
  return {
    exists: true, visible, ratio: Math.round(ratio * 1000) / 1000,
    open: visible && ratio > 0.3, collapsed: !visible || ratio < 0.12,
    display: cs.display, visibility: cs.visibility, opacity: cs.opacity, ariaHidden: p.getAttribute('aria-hidden'),
    panelClass: String(p.className || '').slice(0, 100), bodyClass: String(document.body.className || '').slice(0, 160),
    rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
    launcherVisible, launcherRect,
    launcherExpanded: launcher ? launcher.getAttribute('aria-expanded') : null
  };
})()`;

const CANVAS_EXPR = `(() => {
  const c = document.querySelector('#scene-canvas');
  if (!c) return { exists: false };
  const r = c.getBoundingClientRect();
  let gl = null, renderer = null, glError = null;
  try {
    gl = c.getContext('webgl2');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    }
  } catch (e) { glError = String(e && e.message || e); }
  return {
    exists: true, css: { w: r.width, h: r.height }, buffer: { w: c.width, h: c.height },
    viewport: { w: innerWidth, h: innerHeight }, dpr: devicePixelRatio,
    webgl: !!gl, glLost: gl ? gl.isContextLost() : null, renderer, glError,
    canvasCount: document.querySelectorAll('canvas').length
  };
})()`;

const LOADER_EXPR = `(() => {
  const l = document.querySelector('#loader');
  if (!l) return { present: false, visible: false };
  const cs = getComputedStyle(l);
  const r = l.getBoundingClientRect();
  return {
    present: true,
    visible: cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05 && r.width > 0 && r.height > 0,
    text: (l.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 200),
    width: Math.round(r.width), height: Math.round(r.height),
    display: cs.display, visibility: cs.visibility, opacity: cs.opacity
  };
})()`;

const TEXTS_EXPR = `(() => {
  const t = (id) => { const el = document.getElementById(id); return el ? (el.textContent || '').replace(/\\s+/g, ' ').trim() : null; };
  return { density: t('density-value'), count: t('density-count'), speed: t('rotate-speed-value'), twinkle: t('twinkle-value'), bloom: t('bloom-value'), quality: t('quality-badge') };
})()`;

const THEME_EXPR = `(() => {
  const root = document.querySelector('#themes');
  if (!root) return { exists: false, buttons: [] };
  let els = [...root.querySelectorAll('button')];
  if (!els.length) els = [...new Set([...root.querySelectorAll('[role="radio"], [data-theme], [data-theme-id]')])];
  const buttons = els.map((el, i) => ({
    index: i,
    theme: el.dataset.theme || el.dataset.themeId || el.getAttribute('data-theme-id') || null,
    pressed: el.getAttribute('aria-pressed'), checked: el.getAttribute('aria-checked'),
    text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 24), tag: el.tagName,
    w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height)
  }));
  const pick = (sel) => { const el = document.querySelector(sel); return el && el.dataset ? (el.dataset.theme || null) : null; };
  return {
    exists: true, buttons,
    htmlTheme: document.documentElement.dataset.theme || null,
    bodyTheme: document.body.dataset.theme || null,
    panelTheme: pick('#panel'), uiTheme: pick('#ui'), appTheme: pick('#app'),
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
  };
})()`;

const H1_EXPR = `(() => {
  // 注意：加载遮罩里也有一个 <h1>（loader 标题），主标题应取 #ui 内的 h1。
  const h = document.querySelector('#ui h1') || document.querySelector('.title__name') || document.querySelector('h1');
  if (!h) return { missing: true, h1Count: document.querySelectorAll('h1').length };
  const cs = getComputedStyle(h);
  const r = h.getBoundingClientRect();
  const clipsX = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
  const clipsY = cs.overflowY === 'hidden' || cs.overflowY === 'clip';
  return {
    missing: false, text: (h.textContent || '').replace(/\\s+/g, ' ').trim(),
    visible: cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05 && r.width > 0 && r.height > 0,
    fontSize: parseFloat(cs.fontSize), color: cs.color, fontWeight: cs.fontWeight,
    rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
    // 仅当 overflow 为 hidden/clip 时 scroll 尺寸超出才算被截断；letter-spacing 造成的
    // 尾部留白会让 nowrap 标题 scrollWidth 略大于 clientWidth，但内容并未被裁切。
    clipped: (clipsX && h.scrollWidth > h.clientWidth + 2) || (clipsY && h.scrollHeight > h.clientHeight + 2),
    scrollWidth: h.scrollWidth, clientWidth: h.clientWidth, overflow: cs.overflowX + '/' + cs.overflowY,
    viewport: { w: innerWidth, h: innerHeight }
  };
})()`;

const TITLE_EXPR = `(() => {
  const h = document.querySelector('#ui h1') || document.querySelector('.title__name') || document.querySelector('h1');
  return { title: document.title, h1: h ? h.textContent.trim() : null, readyState: document.readyState, url: location.href, lang: document.documentElement.lang || '' };
})()`;

const H1_VISIBLE_EXPR = `(() => {
  const h = document.querySelector('#ui h1') || document.querySelector('.title__name') || document.querySelector('h1');
  if (!h) return false;
  const cs = getComputedStyle(h);
  const r = h.getBoundingClientRect();
  return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.5 && r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0;
})()`;

// 开场/落款 UI 状态：标题容器（.title，父级 opacity 决定其可见）、h1、skip/replay/launcher/hint/corner 与面板。
// 注意：h1 自身的 computed opacity 不反映父级 .title 的隐藏，所以标题可见性必须以 .title 与 h1 同时为准。
const INTRO_UI_EXPR = `(() => {
  const info = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return { sel, exists: false, visible: false, opacity: 0, rect: null, inert: false };
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const opacity = parseFloat(cs.opacity || '1');
    const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && opacity > 0.05 && r.width > 0 && r.height > 0;
    return {
      sel, exists: true, visible, opacity: Math.round(opacity * 100) / 100,
      rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      inert: !!el.closest('[inert]'),
      hidden: Boolean(el.hidden)
    };
  };
  const de = document.documentElement; const b = document.body;
  return {
    bodyClass: b.className, viewport: { w: innerWidth, h: innerHeight },
    title: info('.title'), h1: info('#ui h1'), skip: info('#skip-intro'), replay: info('#replay-intro'),
    launcher: info('#panel-launcher'), hint: info('.hint'), corner: info('.corner'),
    panel: info('#panel'), panelOpen: b.classList.contains('is-panel-open'),
    scroll: { htmlW: de.scrollWidth, htmlH: de.scrollHeight, bodyW: b.scrollWidth, bodyH: b.scrollHeight }
  };
})()`;

// 点选/可见性小工具：判断两个矩形是否重叠（允许 3px 误差，面积 > 40px² 才算）。
function rectOverlap(a, b, pad = 3) {
  if (!a || !b) return { overlap: false, area: 0 };
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const area = x * y;
  const overlap = area > 40 && x > pad && y > pad;
  return { overlap, area: Math.round(area), w: Math.round(x), h: Math.round(y) };
}
function inViewport(rect, vw, vh, pad = 2) {
  if (!rect) return false;
  return rect.x >= -pad && rect.y >= -pad && rect.x + rect.w <= vw + pad && rect.y + rect.h <= vh + pad;
}
/** 可见元素之间的重叠问题列表（预期可见的 chrome）。 */
function overlapProblems(ui, pairs) {
  const out = [];
  for (const [nameA, nameB] of pairs) {
    const a = ui?.[nameA]; const b = ui?.[nameB];
    if (!a?.visible || !b?.visible) continue;
    const r = rectOverlap(a.rect, b.rect);
    if (r.overlap) out.push(`${nameA}∩${nameB} ${r.w}×${r.h}px（${r.area}px²）`);
  }
  return out;
}
/** 把 INTRO_UI 的可见性概况压成一行，便于 detail。 */
function uiSummary(ui) {
  if (!ui) return 'ui=null';
  const flag = (key) => (ui[key]?.visible ? '1' : '0');
  return `body="${ui.bodyClass}"; title=${flag('title')}, h1=${flag('h1')}, skip=${flag('skip')}, replay=${flag('replay')}, launcher=${flag('launcher')}, hint=${flag('hint')}, corner=${flag('corner')}, panelOpen=${ui.panelOpen ? 1 : 0}`;
}

/* ═════════════════════════════════════════════════════════════════════════
 * 全局状态
 * ═════════════════════════════════════════════════════════════════════════ */
const checks = [];
const observations = [];
const screenshots = [];
const states = {};
const savedImages = new Map();
const report = {
  kind: 'browser-qa',
  startedAt: '',
  finishedAt: '',
  durationMs: 0,
  mode: [...selected].join(','),
  environment: {},
  baseUrl: '',
  server: null,
  parameters: {},
  checks: [],
  observations: [],
  screenshots: [],
  state: {},
  consoleErrors: [],
  pageErrors: [],
  logErrors: [],
  consoleWarnings: [],
  failedRequests: [],
  httpErrors: [],
  externalRequests: [],
  faviconErrors: [],
  network: {},
  static: null,
  issues: [],
  summary: {},
  manualIssues: [],
  manualIssuesError: null,
};
const errors = { console: [], page: [], log: [], warn: [], failed: [], http: [], requests: [], webSockets: [] };
const requestMap = new Map();
let currentPhase = 'init';
let serverProcess = null;
let serverInfo = null;
let chromeProcess = null;
let chromeInfo = null;
let userDataDir = null;
let cdp = null;
let baseUrl = '';
let baseOrigin = '';
let viewport = { width: 1440, height: 900, mobile: false };
let watchdog = null;
let cleaned = false;
let finishing = false;
let staticReport = null;
const sectionDurations = {};

/* ═════════════════════════════════════════════════════════════════════════
 * 通用工具
 * ═════════════════════════════════════════════════════════════════════════ */
const fmt = (value) => {
  if (typeof value !== 'number' || Number.isNaN(value)) return String(value);
  if (Math.abs(value) >= 100) return value.toFixed(0);
  return value.toFixed(3);
};
const snap = (s) => (s
  ? `theme=${s.theme}, tier=${s.tier}, density=${s.density}, autoRotate=${s.autoRotate}, rotateSpeed=${s.rotateSpeed}, twinkle=${s.twinkle}, bloom=${s.bloom}, snow=${s.snow}, particleCount=${s.particleCount}, treeRotation=${fmt(s.treeRotation)}, cameraDistance=${fmt(s.cameraDistance)}, fps=${fmt(s.fps)}`
  : 'state=null');
const pct = (n) => new RegExp(`(?:^|[^0-9])${n}\\s*%`);
const hasDigits = (text) => /\d/.test(text || '');
function observe(text) {
  observations.push(text);
  if (VERBOSE) console.log(`  · ${text}`);
}
function record(section, id, name, ok, detail = '', { severity = 'P1', blocking } = {}) {
  const entry = {
    section, id, name, ok: Boolean(ok), severity,
    blocking: blocking ?? severity !== 'P2',
    detail: typeof detail === 'string' ? detail : JSON.stringify(detail),
  };
  checks.push(entry);
  const text = entry.detail ? ` — ${entry.detail.length > 380 ? `${entry.detail.slice(0, 380)}…` : entry.detail}` : '';
  console.log(`${entry.ok ? '✓' : '✗'} [${section}] ${name}${text}`);
  return entry;
}
function mark() {
  return {
    console: errors.console.length, page: errors.page.length, log: errors.log.length,
    warn: errors.warn.length, failed: errors.failed.length, http: errors.http.length,
    requests: errors.requests.length,
  };
}
function beginPhase(name) { currentPhase = name; }
function isRelevantFailure(item) {
  if (item.canceled) return false;
  if (item.type === 'Document' && /ERR_ABORTED/.test(item.errorText || '')) return false;
  return true;
}
const BENIGN_CONSOLE = [
  /Automatic fallback to software WebGL has been deprecated/i,
  /GroupMarkerNotSet/i,
];
function isFaviconUrl(url) { return /\/favicon\.ico(\?|$)/i.test(url || ''); }
function errorsSince(m) {
  const consoleAll = errors.console.slice(m.console);
  const benign = consoleAll.filter((e) => BENIGN_CONSOLE.some((re) => re.test(e.text || '')));
  const consoleRelevant = consoleAll.filter((e) => !benign.includes(e));
  const page = errors.page.slice(m.page);
  const logAll = errors.log.slice(m.log);
  const logFavicon = logAll.filter((e) => isFaviconUrl(e.url) || /favicon\.ico/.test(e.text || ''));
  const logRelevant = logAll.filter((e) => !logFavicon.includes(e));
  const httpAll = errors.http.slice(m.http);
  const faviconHttp = httpAll.filter((e) => isFaviconUrl(e.url));
  const httpRelevant = httpAll.filter((e) => !faviconHttp.includes(e));
  const failedAll = errors.failed.slice(m.failed);
  const failedRelevant = failedAll.filter(isRelevantFailure);
  const favicon = [
    ...faviconHttp.map((e) => ({ status: e.status, url: e.url, phase: e.phase })),
    ...logFavicon.map((e) => ({ status: 404, url: e.url || 'favicon.ico', phase: e.phase })),
  ];
  return { console: consoleRelevant, page, log: logRelevant, http: httpRelevant, failed: failedRelevant, favicon, benign, aborted: failedAll.length - failedRelevant.length };
}
function cleanParts(e) {
  const parts = [];
  for (const item of e.console) parts.push(`console.error: ${item.text}`);
  for (const item of e.log) parts.push(`log: ${item.text}${item.url ? ` @ ${item.url}` : ''}`);
  for (const item of e.page) parts.push(`pageerror: ${item.text}`);
  for (const item of e.http) parts.push(`HTTP ${item.status}: ${item.url}`);
  for (const item of e.failed) parts.push(`network: ${item.errorText} ${item.url || ''}${item.blockedReason ? ` (${item.blockedReason})` : ''}`);
  return parts;
}
const faviconSeen = new Map();
function recordClean(section, id, label, m, { severity = 'P1' } = {}) {
  const e = errorsSince(m);
  const parts = cleanParts(e);
  for (const f of e.favicon) if (!faviconSeen.has(f.url)) faviconSeen.set(f.url, f);
  const ok = parts.length === 0;
  const extra = [
    e.benign.length ? `忽略 SwiftShader 良性提示 ${e.benign.length} 条` : '',
    e.favicon.length ? 'favicon 404 单独记为 P2' : '',
    e.aborted ? `忽略导航取消 ${e.aborted} 条` : '',
  ].filter(Boolean).join('；');
  record(section, id, label, ok, ok ? `console/pageerror/网络均干净${extra ? `（${extra}）` : ''}` : `${parts.slice(0, 8).join(' | ')}${parts.length > 8 ? ` …共 ${parts.length} 条` : ''}`, { severity });
  return e;
}

/* ═════════════════════════════════════════════════════════════════════════
 * PNG 解码 / 图像统计 / 图像差异（零依赖，支持 8bit RGB/RGBA 非隔行）
 * ═════════════════════════════════════════════════════════════════════════ */
function decodePng(buffer) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(signature)) throw new Error('不是 PNG 数据');
  let offset = 8;
  let width = 0; let height = 0; let bitDepth = 0; let colorType = 0; let interlace = 0;
  const idat = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const start = offset + 8;
    const data = buffer.subarray(start, start + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = start + length + 4;
  }
  if (!width || !height) throw new Error('PNG 缺少 IHDR');
  if (bitDepth !== 8) throw new Error(`不支持的 PNG 位深 ${bitDepth}`);
  if (interlace !== 0) throw new Error('不支持隔行 PNG');
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  if (!channels) throw new Error(`不支持的 PNG colorType ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  let pos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[pos]; pos += 1;
    const row = Buffer.from(raw.subarray(pos, pos + stride)); pos += stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? row[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = row[x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        v = (v + pr) & 255;
      } else if (filter !== 0) {
        throw new Error(`不支持的 PNG filter ${filter}`);
      }
      row[x] = v;
    }
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const j = x * channels;
      if (channels === 4) {
        out[i] = row[j]; out[i + 1] = row[j + 1]; out[i + 2] = row[j + 2]; out[i + 3] = row[j + 3];
      } else if (channels === 3) {
        out[i] = row[j]; out[i + 1] = row[j + 1]; out[i + 2] = row[j + 2]; out[i + 3] = 255;
      } else {
        out[i] = row[j]; out[i + 1] = row[j]; out[i + 2] = row[j]; out[i + 3] = 255;
      }
    }
    prev = row;
  }
  return { width, height, data: out };
}

function percentileFromHist(hist, total, q) {
  let target = total * q;
  for (let i = 0; i < hist.length; i += 1) {
    target -= hist[i];
    if (target <= 0) return i;
  }
  return hist.length - 1;
}

function imageStats(img) {
  const { width: W, height: H, data } = img;
  const total = W * H;
  const gridSum = new Array(9).fill(0);
  const gridN = new Array(9).fill(0);
  const hist = new Array(256).fill(0);
  let sum = 0; let sum2 = 0; let bright = 0; let veryBright = 0; let warm = 0; let dark = 0; let centerBright = 0; let maxLuma = 0;
  for (let y = 0; y < H; y += 1) {
    const gy = Math.min(2, Math.floor((y * 3) / H));
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += l; sum2 += l * l;
      if (l > maxLuma) maxLuma = l;
      const cell = gy * 3 + Math.min(2, Math.floor((x * 3) / W));
      gridSum[cell] += l; gridN[cell] += 1;
      if (l > 64) {
        bright += 1;
        if (x >= W * 0.25 && x <= W * 0.75 && y >= H * 0.03 && y <= H * 0.97) centerBright += 1;
      }
      if (l > 240) veryBright += 1;
      if (l < 8) dark += 1;
      if (r > 80 && r > g && g >= b && r - b > 20) warm += 1;
      hist[Math.min(255, Math.floor(l))] += 1;
    }
  }
  const mean = sum / total;
  const variance = Math.max(0, sum2 / total - mean * mean);
  const gridMean = gridSum.map((value, index) => Number((value / Math.max(1, gridN[index])).toFixed(2)));
  return {
    width: W, height: H,
    meanLuma: Number(mean.toFixed(2)),
    lumaStd: Number(Math.sqrt(variance).toFixed(2)),
    brightFrac: Number((bright / total).toFixed(4)),
    veryBrightFrac: Number((veryBright / total).toFixed(4)),
    darkFrac: Number((dark / total).toFixed(4)),
    warmFrac: Number((warm / total).toFixed(4)),
    centerBrightShare: Number((centerBright / Math.max(1, bright)).toFixed(3)),
    gridMean,
    p50: percentileFromHist(hist, total, 0.5),
    p90: percentileFromHist(hist, total, 0.9),
    p99: percentileFromHist(hist, total, 0.99),
    maxLuma: Math.round(maxLuma),
    // 树体存在性启发式区域：避开顶星（上半 y<0.34）、地面暖光（y>0.84）与右侧面板（x>0.68 桌面）。
    // 树体缺失时该区域应只有背景/雪（实测 warm≈0、bright≈3-4%）；有树时 warm 6-7%、bright 20%+。
    regions: {
      // 落款布局（finale，宽屏）：树中心在约 64% 屏宽、面板默认收起；区域避开左侧标题/祝福语与右侧面板（面板开时从 x≈0.75 起）。
      desktopTree: regionStats(img, { x0: 0.50, x1: 0.74, y0: 0.35, y1: 0.84 }),
      // 移动端（窄屏）：树保持居中，标题在顶部、祝福语在树下方；区域避开标题与底部祝福语。
      mobileTree: regionStats(img, { x0: 0.15, x1: 0.85, y0: 0.34, y1: 0.80 }),
      // 移动端 finale 祝福语带（narrowGreetingScale 0.70 / Y -2.45：约 y 0.82–0.90、x 0.26–0.74）；含少量光池内缘，仅作存在性/目检辅助。
      mobileGreeting: regionStats(img, { x0: 0.26, x1: 0.74, y0: 0.81, y1: 0.93 }),
      star: regionStats(img, { x0: 0.35, x1: 0.65, y0: 0.02, y1: 0.22 }),
      ground: regionStats(img, { x0: 0.30, x1: 0.70, y0: 0.82, y1: 0.97 }),
      // 开场（playing 阶段树居中）诊断区域：
      introTree: regionStats(img, { x0: 0.32, x1: 0.68, y0: 0.32, y1: 0.82 }),
      introCenter: regionStats(img, { x0: 0.40, x1: 0.60, y0: 0.34, y1: 0.66 }),
      introGround: regionStats(img, { x0: 0.25, x1: 0.75, y0: 0.66, y1: 0.94 }),
      introGreeting: regionStats(img, { x0: 0.17, x1: 0.34, y0: 0.36, y1: 0.64 }),
    },
  };
}

/** 子区域统计（比例坐标）；用于树体存在性、星区/地面区诊断。 */
function regionStats(img, { x0, x1, y0, y1 }) {
  const { width: W, height: H, data } = img;
  const X0 = Math.max(0, Math.floor(W * x0)); const X1 = Math.min(W, Math.ceil(W * x1));
  const Y0 = Math.max(0, Math.floor(H * y0)); const Y1 = Math.min(H, Math.ceil(H * y1));
  let n = 0; let sum = 0; let bright = 0; let veryBright = 0; let warm = 0; let dark = 0; let maxLuma = 0;
  const cols = new Set();
  for (let y = Y0; y < Y1; y += 1) {
    for (let x = X0; x < X1; x += 1) {
      const i = (y * W + x) * 4;
      const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      n += 1; sum += l;
      if (l > maxLuma) maxLuma = l;
      if (l > 64) { bright += 1; cols.add(x); if (l > 240) veryBright += 1; }
      if (l < 8) dark += 1;
      if (r > 80 && r > g && g >= b && r - b > 20) warm += 1;
    }
  }
  const denom = Math.max(1, n);
  return {
    pixels: n,
    meanLuma: Number((sum / denom).toFixed(2)),
    brightFrac: Number((bright / denom).toFixed(4)),
    veryBrightFrac: Number((veryBright / denom).toFixed(4)),
    darkFrac: Number((dark / denom).toFixed(4)),
    warmFrac: Number((warm / denom).toFixed(4)),
    brightColFrac: Number((cols.size / Math.max(1, X1 - X0)).toFixed(3)),
    maxLuma: Math.round(maxLuma),
  };
}

function imageDiff(imageA, imageB) {
  if (!imageA || !imageB) return null;
  if (imageA.width !== imageB.width || imageA.height !== imageB.height) return { error: `尺寸不一致 ${imageA.width}×${imageA.height} vs ${imageB.width}×${imageB.height}` };
  const a = imageA.data; const b = imageB.data;
  let sum = 0; let changed = 0; let count = 0; let sumA = 0; let sumB = 0;
  for (let i = 0; i < a.length; i += 4) {
    const dr = Math.abs(a[i] - b[i]);
    const dg = Math.abs(a[i + 1] - b[i + 1]);
    const db = Math.abs(a[i + 2] - b[i + 2]);
    sum += (dr + dg + db) / 3;
    if (Math.max(dr, dg, db) > 24) changed += 1;
    sumA += 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];
    sumB += 0.2126 * b[i] + 0.7152 * b[i + 1] + 0.0722 * b[i + 2];
    count += 1;
  }
  return {
    meanAbsDiff: Number((sum / count).toFixed(3)),
    changedFrac: Number((changed / count).toFixed(4)),
    meanLumaA: Number((sumA / count).toFixed(2)),
    meanLumaB: Number((sumB / count).toFixed(2)),
  };
}

/* ═════════════════════════════════════════════════════════════════════════
 * CDP 客户端
 * ═════════════════════════════════════════════════════════════════════════ */
class CDP {
  constructor(url) {
    this.url = url;
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
  }
  async open() {
    this.socket = new WebSocket(this.url);
    await new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => rejectPromise(new Error('WebSocket 连接超时')), 15000);
      this.socket.addEventListener('open', () => { clearTimeout(timer); resolvePromise(); }, { once: true });
      this.socket.addEventListener('error', (event) => { clearTimeout(timer); rejectPromise(new Error(`WebSocket 连接失败：${event?.message ?? 'unknown'}`)); }, { once: true });
    });
    this.socket.addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (pending.timer) clearTimeout(pending.timer);
        if (message.error) pending.reject(new Error(`${message.error.message} (${message.error.code})`));
        else pending.resolve(message.result);
        return;
      }
      const list = this.listeners.get(message.method);
      if (!list) return;
      for (const listener of list) {
        try { listener(message.params || {}); } catch (error) { console.error(`CDP listener ${message.method} 失败：`, safeName(error)); }
      }
    });
    this.socket.addEventListener('close', () => {
      this.closed = true;
      for (const pending of this.pending.values()) {
        if (pending.timer) clearTimeout(pending.timer);
        pending.reject(new Error('CDP WebSocket 已关闭'));
      }
      this.pending.clear();
    });
  }
  send(method, params = {}, timeoutMs = 30000) {
    if (this.closed || !this.socket) return Promise.reject(new Error(`CDP 连接已关闭（${method}）`));
    const id = this.nextId++;
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectPromise(new Error(`CDP 超时：${method} (${timeoutMs}ms)`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise, timer });
      try {
        this.socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectPromise(error);
      }
    });
  }
  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(listener);
  }
  off(method, listener) {
    const list = this.listeners.get(method);
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }
  once(method, timeout = 20000) {
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        const list = this.listeners.get(method) || [];
        const index = list.indexOf(handler);
        if (index >= 0) list.splice(index, 1);
        rejectPromise(new Error(`等待 ${method} 超时`));
      }, timeout);
      const handler = (params) => {
        clearTimeout(timer);
        const list = this.listeners.get(method) || [];
        const index = list.indexOf(handler);
        if (index >= 0) list.splice(index, 1);
        resolvePromise(params);
      };
      this.on(method, handler);
    });
  }
  close() {
    try { this.socket?.close(); } catch { /* ignore */ }
  }
}

/* ═════════════════════════════════════════════════════════════════════════
 * 进程/服务/浏览器生命周期
 * ═════════════════════════════════════════════════════════════════════════ */
async function freePort() {
  const server = net.createServer();
  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', resolvePromise);
  });
  const port = server.address().port;
  await new Promise((resolvePromise) => server.close(resolvePromise));
  return port;
}
async function fetchOk(url, timeout = 2500) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    return response.ok;
  } catch { return false; }
}
function findChrome() {
  const candidates = [
    argValue('chrome', ''),
    process.env.CHROME_PATH || '',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate));
}
function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10000 });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch { /* ignore */ }
}
async function ensureServer() {
  const provided = argValue('base', process.env.BASE_URL || '');
  if (provided) {
    baseUrl = /^https?:\/\//i.test(provided) ? provided : `http://${provided}`;
    if (!(await fetchOk(baseUrl, 5000))) throw new Error(`BASE_URL 不可访问：${baseUrl}`);
    baseOrigin = new URL(baseUrl).origin;
    serverInfo = { mode: 'external', url: baseUrl };
    report.baseUrl = baseUrl;
    console.log(`服务：复用 ${baseUrl}`);
    return;
  }
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}/`;
  baseOrigin = new URL(baseUrl).origin;
  const serveScript = join(ROOT, 'serve.mjs');
  if (!existsSync(serveScript)) throw new Error('缺少 serve.mjs，且未提供 BASE_URL');
  serverProcess = spawn(process.execPath, [serveScript, '--port', String(port)], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
  serverProcess.on('error', () => { /* 下面以可访问性判断 */ });
  let up = false;
  for (let i = 0; i < 100; i += 1) {
    if (await fetchOk(baseUrl, 1200)) { up = true; break; }
    await sleep(150);
  }
  if (!up) throw new Error(`本地服务器未能启动（${baseUrl}）`);
  serverInfo = { mode: 'spawned', port, pid: serverProcess.pid, url: baseUrl };
  report.baseUrl = baseUrl;
  console.log(`服务：已启动 node serve.mjs --port ${port}`);
}
async function startChrome() {
  const chromePath = findChrome();
  if (!chromePath) throw new Error('未找到 Chrome/Edge。请设置 CHROME_PATH 或 --chrome <path>。');
  const port = await freePort();
  userDataDir = await mkdtemp(join(tmpdir(), 'xmas-qa-'));
  const args = [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-extensions',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--hide-scrollbars',
    '--mute-audio',
    '--force-device-scale-factor=1',
    '--force-color-profile=srgb',
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--window-size=1440,900',
    'about:blank',
  ];
  chromeProcess = spawn(chromePath, args, { stdio: 'ignore', windowsHide: true });
  const devtools = `http://127.0.0.1:${port}`;
  let version = null;
  for (let i = 0; i < 160; i += 1) {
    try {
      const response = await fetch(`${devtools}/json/version`, { signal: AbortSignal.timeout(1200) });
      if (response.ok) { version = await response.json(); break; }
    } catch { /* retry */ }
    if (chromeProcess.exitCode !== null) throw new Error(`Chrome 提前退出（exit ${chromeProcess.exitCode}）`);
    await sleep(200);
  }
  if (!version) throw new Error('Chrome DevTools 端点未就绪');
  let target = null;
  try {
    const response = await fetch(`${devtools}/json/new?about:blank`, { method: 'PUT' });
    if (response.ok) target = await response.json();
  } catch { /* fallback */ }
  if (!target?.webSocketDebuggerUrl) {
    const list = await (await fetch(`${devtools}/json/list`)).json();
    target = list.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
  }
  if (!target?.webSocketDebuggerUrl) throw new Error('未找到可用的 page target');
  cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.open();
  chromeInfo = { path: chromePath, version: version.Browser || '', userAgent: version['User-Agent'] || '', port, flags: args.filter((a) => a !== 'about:blank' && !a.startsWith('--user-data-dir')) };
  report.environment.chrome = chromeInfo;
  console.log(`Chrome：${version.Browser || chromePath}`);
}
async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  try {
    if (cdp) {
      try { await Promise.race([cdp.send('Browser.close', {}, 1200), sleep(1300)]); } catch { /* ignore */ }
      cdp.close();
    }
  } catch { /* ignore */ }
  await sleep(200);
  if (chromeProcess?.pid) killTree(chromeProcess.pid);
  if (serverProcess?.pid) killTree(serverProcess.pid);
  if (userDataDir) {
    for (let i = 0; i < 4; i += 1) {
      try { await rm(userDataDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 }); break; } catch { await sleep(300); }
    }
  }
}

/* ═════════════════════════════════════════════════════════════════════════
 * 采集器
 * ═════════════════════════════════════════════════════════════════════════ */
function consoleArgText(args = []) {
  return args.map((arg) => {
    if (arg.value !== undefined) return typeof arg.value === 'string' ? arg.value : JSON.stringify(arg.value);
    if (arg.description) return arg.description;
    if (arg.unserializableValue) return arg.unserializableValue;
    return arg.type || '?';
  }).join(' ');
}
function installCollectors() {
  cdp.on('Runtime.consoleAPICalled', (params) => {
    const text = consoleArgText(params.args);
    const item = { phase: currentPhase, text, type: params.type };
    if (params.type === 'error') errors.console.push(item);
    else if (params.type === 'warning' || params.type === 'assert') errors.warn.push(item);
  });
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    const d = exceptionDetails || {};
    errors.page.push({
      phase: currentPhase,
      text: d.exception?.description || d.text || 'unknown exception',
      url: d.url || '', line: d.lineNumber, column: d.columnNumber,
    });
  });
  cdp.on('Log.entryAdded', ({ entry }) => {
    if (!entry) return;
    if (entry.level === 'error') errors.log.push({ phase: currentPhase, text: entry.text || '', source: entry.source || '', url: entry.url || '' });
    else if (entry.level === 'warning') errors.warn.push({ phase: currentPhase, text: entry.text || '', source: entry.source || '', url: entry.url || '' });
  });
  cdp.on('Network.requestWillBeSent', ({ requestId, request, type }) => {
    if (!request?.url) return;
    requestMap.set(requestId, { url: request.url, type: type || '' });
    errors.requests.push({ phase: currentPhase, url: request.url, type: type || '', method: request.method || 'GET' });
  });
  cdp.on('Network.responseReceived', ({ response, type }) => {
    if (response && response.status >= 400) errors.http.push({ phase: currentPhase, status: response.status, url: response.url, type: type || '' });
  });
  cdp.on('Network.loadingFailed', ({ requestId, errorText, type, canceled, blockedReason }) => {
    const req = requestMap.get(requestId);
    errors.failed.push({
      phase: currentPhase, url: req?.url || '', type: type || req?.type || '',
      errorText: errorText || '', canceled: Boolean(canceled), blockedReason: blockedReason || '',
    });
  });
  cdp.on('Network.webSocketCreated', ({ url }) => {
    errors.webSockets.push({ phase: currentPhase, url });
  });
}
function isExternalUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin !== baseOrigin;
    if (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') {
      return `http://${parsed.host}` !== baseOrigin && `https://${parsed.host}` !== baseOrigin;
    }
    return false;
  } catch { return false; }
}
function externalRequestList() {
  const map = new Map();
  for (const item of [...errors.requests, ...errors.webSockets]) {
    if (!isExternalUrl(item.url)) continue;
    if (!map.has(item.url)) map.set(item.url, { url: item.url, type: item.type || 'websocket', phase: item.phase });
  }
  return [...map.values()];
}

/* ═════════════════════════════════════════════════════════════════════════
 * 页面辅助
 * ═════════════════════════════════════════════════════════════════════════ */
function pageUrl(params = {}) {
  const url = new URL(baseUrl);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}
async function evaluate(expression, { timeout = 30000, awaitPromise = true } = {}) {
  const result = await cdp.send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise, userGesture: true,
  }, timeout);
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    const text = details.exception?.description || details.text || '页面求值异常';
    const error = new Error(text);
    error.pageException = true;
    throw error;
  }
  return result.result?.value;
}
async function waitFor(expression, timeout = 30000, interval = 250) {
  const end = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < end) {
    try {
      const value = await evaluate(expression);
      if (value) return value;
    } catch (error) { lastError = error; }
    await sleep(interval);
  }
  if (lastError && VERBOSE) console.log(`  · waitFor 超时，最后一次错误：${safeName(lastError)}`);
  return null;
}
async function state() {
  try {
    const value = await evaluate(STATE_EXPR);
    if (value && value.__stateError) return null;
    return value;
  } catch { return null; }
}
async function waitState(predicate, timeout = 6000, interval = 160) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = await state();
    if (s) {
      try { if (predicate(s)) return s; } catch { /* ignore predicate error */ }
    }
    await sleep(interval);
  }
  return null;
}
/* ── 开场状态辅助（新 intro 时间线） ─────────────────────────────────── */
function introModeOf(s) {
  if (!s) return null;
  if (typeof s.introMode === 'string' && s.introMode) return s.introMode;
  if (s.introComplete === true) return 'finale';
  if (s.introPlaying === true) return 'playing';
  if (Number(s.layoutProgress) > 0) return 'finalizing';
  return 'loading';
}
function isIntroFinale(s) {
  return Boolean(s && (s.introComplete === true || introModeOf(s) === 'finale'));
}
function isIntroPlaying(s) {
  return Boolean(s && !s.introComplete && introModeOf(s) === 'playing');
}
async function getIntroUi() {
  try { return await evaluate(INTRO_UI_EXPR); } catch { return null; }
}
async function waitIntroState(predicate, timeout = 8000, interval = 60) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = await state();
    if (s) { try { if (predicate(s)) return s; } catch { /* ignore */ } }
    await sleep(interval);
  }
  return null;
}
async function panelState() {
  try { return await evaluate(PANEL_EXPR); } catch { return { exists: false, visible: false, ratio: 0, open: false, collapsed: true, launcherVisible: false }; }
}
async function waitPanel(predicate, timeout = 6000, interval = 200) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const ps = await panelState();
    try { if (predicate(ps)) return ps; } catch { /* ignore */ }
    await sleep(interval);
  }
  return null;
}
async function pageDebug() {
  try {
    return await evaluate(`(() => {
      let state = null;
      try {
        const raw = window.__XMAS__ && window.__XMAS__.getState ? window.__XMAS__.getState() : null;
        state = raw ? JSON.parse(JSON.stringify(raw)) : null;
      } catch (e) { state = { error: String(e && e.message || e) }; }
      const l = document.querySelector('#loader');
      let loader = null;
      if (l) {
        const cs = getComputedStyle(l); const r = l.getBoundingClientRect();
        loader = { display: cs.display, visibility: cs.visibility, opacity: cs.opacity, w: Math.round(r.width), h: Math.round(r.height), text: (l.innerText || '').slice(0, 160) };
      }
      const c = document.querySelector('#scene-canvas');
      const cr = c ? c.getBoundingClientRect() : null;
      return {
        readyState: document.readyState, url: location.href, title: document.title, hasXmas: !!window.__XMAS__,
        state, loader, canvas: c ? { cssW: Math.round(cr.width), cssH: Math.round(cr.height), w: c.width, h: c.height } : null,
        bodyClass: String(document.body.className || '')
      };
    })()`);
  } catch (error) { return { evalError: safeName(error) }; }
}
async function navigate(url, phase, { sampleLoader = false, loaderShotName = '' } = {}) {
  beginPhase(phase);
  const m = mark();
  const loadPromise = cdp.once('Page.loadEventFired', 45000).catch(() => null);
  await cdp.send('Page.navigate', { url });
  let loader = null;
  let loaderShot = null;
  if (sampleLoader) {
    const end = Date.now() + 4500;
    while (Date.now() < end) {
      let info = null;
      try { info = await evaluate(LOADER_EXPR); } catch { /* navigation in progress */ }
      if (info?.visible) {
        loader = info;
        if (loaderShotName && !loaderShot) {
          // 等进度条推进到一定百分比再截（避免只拍到 0% 初始帧）；最多等 14s；若 ready 已置位则立即截（可能处于淡出）。
          const shotDeadline = Date.now() + 14000;
          let pct = 0;
          let readyNow = false;
          while (Date.now() < shotDeadline) {
            let st = null;
            try {
              st = await evaluate(`(() => { const el = document.getElementById('loader-percent'); const s = window.__XMAS__ && window.__XMAS__.getState ? window.__XMAS__.getState() : null; return { pct: el ? (el.textContent || '') : '', ready: !!(s && s.ready) }; })()`);
            } catch { /* ignore */ }
            pct = st ? (parseInt(String(st.pct).replace(/[^0-9]/g, ''), 10) || 0) : 0;
            readyNow = Boolean(st?.ready);
            if (readyNow || pct >= 25) break;
            await sleep(110);
          }
          try {
            loaderShot = await capture(loaderShotName, { section: 'loader', expected: { width: viewport.width, height: viewport.height } });
            observe(`已捕获加载遮罩截图 qa/${loaderShotName}（进度 ${pct}%${readyNow ? '，截取时 ready 已置位' : ''}；loader ${info.width}×${info.height}）`);
          } catch (error) {
            observe(`捕获加载遮罩截图失败：${safeName(error)}`);
          }
        }
        break;
      }
      let ready = false;
      try { ready = await evaluate('window.__XMAS__ && window.__XMAS__.getState && window.__XMAS__.getState().ready === true'); } catch { /* ignore */ }
      if (ready) break;
      await sleep(90);
    }
  }
  await loadPromise;
  const complete = await waitFor('document.readyState === "complete"', 20000, 150);
  return { mark: m, loader, loaderShot, complete: Boolean(complete), url };
}
async function setViewport({ width, height, mobile = false, touch = false }) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile,
    screenWidth: width, screenHeight: height,
  });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
  viewport = { width, height, mobile };
  await sleep(mobile ? 550 : 300);
}
async function waitReady(timeout = READY_TIMEOUT) {
  return waitFor(READY_EXPR, timeout, 300);
}
async function setReducedMotion(value = 'no-preference') {
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-reduced-motion', value },
      { name: 'prefers-color-scheme', value: 'dark' },
    ],
  });
  await sleep(120);
}
async function overflowInfo() {
  try {
    return await evaluate(`(() => {
      const de = document.documentElement; const b = document.body;
      return {
        innerWidth, innerHeight, dpr: devicePixelRatio,
        htmlScrollW: de.scrollWidth, htmlScrollH: de.scrollHeight,
        bodyScrollW: b.scrollWidth, bodyScrollH: b.scrollHeight,
        htmlClientW: de.clientWidth, htmlClientH: de.clientHeight,
        htmlOverflow: getComputedStyle(de).overflow, bodyOverflow: getComputedStyle(b).overflow
      };
    })()`);
  } catch { return null; }
}
function overflowProblems(info) {
  if (!info) return ['无法读取滚动尺寸'];
  const out = [];
  if (info.htmlScrollW > info.innerWidth + 1) out.push(`html.scrollWidth ${info.htmlScrollW} > ${info.innerWidth}`);
  if (info.bodyScrollW > info.innerWidth + 1) out.push(`body.scrollWidth ${info.bodyScrollW} > ${info.innerWidth}`);
  if (info.htmlScrollH > info.innerHeight + 1) out.push(`html.scrollHeight ${info.htmlScrollH} > ${info.innerHeight}`);
  if (info.bodyScrollH > info.innerHeight + 1) out.push(`body.scrollHeight ${info.bodyScrollH} > ${info.innerHeight}`);
  return out;
}

/* ═════════════════════════════════════════════════════════════════════════
 * 截图 / 图像检查
 * ═════════════════════════════════════════════════════════════════════════ */
async function grab() {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }, 90000);
      const buffer = Buffer.from(result.data, 'base64');
      let img = null; let decodeError = '';
      try { img = decodePng(buffer); } catch (error) { decodeError = safeName(error); }
      return { buffer, img, stats: img ? imageStats(img) : null, decodeError };
    } catch (error) {
      lastError = error;
      await sleep(600);
    }
  }
  throw lastError || new Error('截图失败');
}
/** 把一段 PNG buffer 落盘 + 解码统计 + 记入 screenshots（截图与 screencast 帧共用）。 */
async function saveImage(name, buffer, { section = 'screenshots', expected = null, meta = null } = {}) {
  let img = null; let decodeError = '';
  try { img = decodePng(buffer); } catch (error) { decodeError = safeName(error); }
  const stats = img ? imageStats(img) : null;
  const file = join(QA_DIR, name);
  await writeFile(file, buffer);
  const entry = {
    name, path: `qa/${name}`, bytes: buffer.length,
    width: img?.width ?? null, height: img?.height ?? null,
    stats, decodeError: decodeError || null, section,
    capturedAt: new Date().toISOString(),
    ...(meta || {}),
  };
  screenshots.push(entry);
  if (img) savedImages.set(name, img);
  const exp = expected || { width: viewport.width, height: viewport.height };
  const dimsOk = Boolean(img && img.width === exp.width && img.height === exp.height);
  if (!dimsOk) {
    record(section, `shot-${String(name).replace(/[^a-zA-Z0-9]+/g, '-')}-dims`, `截图 ${name} 尺寸为 ${exp.width}×${exp.height}`, false,
      img ? `实际 ${img.width}×${img.height}` : `PNG 解码失败：${decodeError || 'unknown'}`, { severity: 'P1' });
  }
  console.log(`  📸 qa/${name} ${img ? `${img.width}×${img.height}` : 'decode-failed'}${stats ? ` meanLuma=${stats.meanLuma} bright=${(stats.brightFrac * 100).toFixed(2)}% warm=${(stats.warmFrac * 100).toFixed(2)}%` : ''} (${(buffer.length / 1024).toFixed(0)} KB)${meta?.introElapsed != null ? ` [elapsed≈${Number(meta.introElapsed).toFixed(2)}s]` : ''}`);
  return { buffer, img, stats, decodeError, entry, dimsOk };
}
async function capture(name, { section = 'screenshots', expected = null, meta = null } = {}) {
  const g = await grab();
  const saved = await saveImage(name, g.buffer, { section, expected, meta: { ...(meta || {}), captureMethod: 'Page.captureScreenshot' } });
  return { ...g, ...saved };
}
async function safeCapture(name, section = 'screenshots') {
  try { return await capture(name, { section, expected: { width: viewport.width, height: viewport.height } }); } catch (error) {
    observe(`截图 ${name} 失败：${safeName(error)}`);
    return null;
  }
}
function nonBlackCheck(section, id, label, stats, { severity = 'P0' } = {}) {
  if (!stats) {
    record(section, id, label, false, '无法解码截图，无法判断画面', { severity });
    return;
  }
  const problems = [];
  if (!(stats.meanLuma >= 2.0)) problems.push(`平均亮度 ${stats.meanLuma} < 2.0`);
  if (!(stats.brightFrac >= 0.0015)) problems.push(`亮部占比 ${(stats.brightFrac * 100).toFixed(3)}% < 0.15%`);
  if (!(stats.lumaStd >= 3.5)) problems.push(`亮度标准差 ${stats.lumaStd} < 3.5`);
  if (!(stats.p99 >= 35)) problems.push(`p99 亮度 ${stats.p99} < 35`);
  record(section, id, label, problems.length === 0,
    problems.length ? problems.join('；') : `meanLuma=${stats.meanLuma}, lumaStd=${stats.lumaStd}, bright=${(stats.brightFrac * 100).toFixed(2)}%, p99=${stats.p99}, max=${stats.maxLuma}`,
    { severity });
}
/** 开场关键帧的非黑检查：阈值比成品画面宽松（早期星轨帧本来就较暗），只拦截真正的黑屏/空帧。 */
function introFrameCheck(section, id, label, stats, { severity = 'P0' } = {}) {
  if (!stats) { record(section, id, label, false, '无法解码截图，无法判断画面', { severity }); return; }
  const problems = [];
  if (!(stats.meanLuma >= 0.6)) problems.push(`平均亮度 ${stats.meanLuma} < 0.6（疑似黑屏）`);
  if (!(stats.brightFrac >= 0.00015)) problems.push(`亮部占比 ${(stats.brightFrac * 100).toFixed(3)}% < 0.015%`);
  if (!(stats.maxLuma >= 40)) problems.push(`最高亮度 ${stats.maxLuma} < 40（无发光内容）`);
  record(section, id, label, problems.length === 0,
    problems.length ? problems.join('；') : `meanLuma=${stats.meanLuma}, bright=${(stats.brightFrac * 100).toFixed(2)}%, max=${stats.maxLuma}, p99=${stats.p99}`,
    { severity });
}
/** 通用区域检查：给定 imageStats().regions 的某个区域与阈值。 */
function regionCheck(section, id, label, region, { minBright, minWarm, minMean, maxMean, severity = 'P1', regionName = '' } = {}) {
  if (!region) { record(section, id, label, false, '缺少区域统计', { severity }); return; }
  const problems = [];
  if (minBright != null && !(region.brightFrac >= minBright)) problems.push(`亮部占比 ${(region.brightFrac * 100).toFixed(2)}% < ${(minBright * 100).toFixed(2)}%`);
  if (minWarm != null && !(region.warmFrac >= minWarm)) problems.push(`暖金占比 ${(region.warmFrac * 100).toFixed(2)}% < ${(minWarm * 100).toFixed(2)}%`);
  if (minMean != null && !(region.meanLuma >= minMean)) problems.push(`平均亮度 ${region.meanLuma} < ${minMean}`);
  if (maxMean != null && !(region.meanLuma <= maxMean)) problems.push(`平均亮度 ${region.meanLuma} > ${maxMean}（可能过曝）`);
  record(section, id, label, problems.length === 0,
    problems.length ? `${problems.join('；')}；区域=${regionName || 'region'} bright=${(region.brightFrac * 100).toFixed(2)}%, warm=${(region.warmFrac * 100).toFixed(2)}%, mean=${region.meanLuma}`
      : `${regionName || 'region'} bright=${(region.brightFrac * 100).toFixed(2)}%, warm=${(region.warmFrac * 100).toFixed(2)}%, mean=${region.meanLuma}, 过亮=${(region.veryBrightFrac * 100).toFixed(2)}%`,
    { severity });
}
function treePixelsCheck(section, id, label, stats, { expectWarm = false, severity = 'P1' } = {}) {
  if (!stats) { record(section, id, label, false, '无法解码截图', { severity }); return; }
  const problems = [];
  if (!(stats.centerBrightShare >= 0.28)) problems.push(`亮部中心集中度 ${stats.centerBrightShare} < 0.28（主体可能不在画面中央/未渲染出树）`);
  if (expectWarm && !(stats.warmFrac >= 0.0008)) problems.push(`暖金像素占比 ${(stats.warmFrac * 100).toFixed(3)}% < 0.08%（暖金树体可能未渲染）`);
  record(section, id, label, problems.length === 0,
    problems.length ? problems.join('；') : `中心亮部集中度=${stats.centerBrightShare}, 暖金=${(stats.warmFrac * 100).toFixed(2)}%, 过亮像素=${(stats.veryBrightFrac * 100).toFixed(2)}%`,
    { severity });
}
/**
 * 树体存在性检查（启发式，配合逐张目检）：
 *   - 区域避开顶星/地面/面板；树体缺失时该区域只有背景与雪。
 *   - golden 系：树体区域暖金像素 ≥ 1.5%（桌面）/ 0.8%（移动）且亮部占比 ≥ 8% / 5%。
 *   - 其它主题（冰蓝/红绿/极光）：不要求暖金，用亮部占比 + 很亮像素兜底。
 * 实测（旧版树体未渲染的 golden）：桌面区域 warm=0、bright=3.8%；树正常时 warm≈6.6%、bright≈21%。
 */
/** 移动端测量辅助：统计某矩形带内“暖黄金色亮点”的像素包围盒（含少量光池金边，仅作尺寸/位置记录，不作硬断言）。 */
function warmBandStats(img, { x0, y0, x1, y1 }, { lumaMin = 85 } = {}) {
  if (!img || !img.data) return null;
  const { width, height, data } = img;
  let minX = Infinity; let minY = Infinity; let maxX = -1; let maxY = -1; let count = 0;
  for (let y = Math.max(0, y0); y < Math.min(height, y1); y += 1) {
    for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 1) {
      const i = (y * width + x) * 4;
      const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (luma > lumaMin && r > g * 1.04 && g > b * 1.05) {
        count += 1;
        if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
      }
    }
  }
  return count ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, count } : { x: null, y: null, w: 0, h: 0, count: 0 };
}
function treeBodyCheck(section, id, label, stats, { expectWarm = true, mobile = false, severity = 'P0', minBright: minBrightOverride, minWarm: minWarmOverride } = {}) {
  if (!stats?.regions) { record(section, id, label, false, '无法解码截图/缺少区域统计', { severity }); return; }
  const region = mobile ? stats.regions.mobileTree : stats.regions.desktopTree;
  const minBright = minBrightOverride ?? (mobile ? 0.04 : 0.06);
  const minWarm = minWarmOverride ?? (mobile ? 0.006 : 0.008);
  const problems = [];
  if (!(region.brightFrac >= minBright)) problems.push(`树体区域亮部占比 ${(region.brightFrac * 100).toFixed(2)}%（阈值 ${(minBright * 100).toFixed(0)}%）`);
  if (expectWarm && !(region.warmFrac >= minWarm)) problems.push(`树体区域暖金占比 ${(region.warmFrac * 100).toFixed(2)}%（阈值 ${(minWarm * 100).toFixed(1)}%）`);
  record(section, id, label, problems.length === 0,
    problems.length
      ? `${problems.join('；')}；区域=${mobile ? 'mobileTree' : 'desktopTree'} meanLuma=${region.meanLuma}, bright=${(region.brightFrac * 100).toFixed(2)}%, warm=${(region.warmFrac * 100).toFixed(2)}%, 有亮部列=${region.brightColFrac}`
      : `树体区域 bright=${(region.brightFrac * 100).toFixed(2)}%, warm=${(region.warmFrac * 100).toFixed(2)}%, meanLuma=${region.meanLuma}, 有亮部列=${region.brightColFrac}${expectWarm ? '' : '（非暖金主题，仅亮部判定）'}`,
    { severity });
}
async function canvasCheck(section, prefix) {
  let info = null;
  try { info = await evaluate(CANVAS_EXPR); } catch (error) { info = { exists: false, error: safeName(error) }; }
  if (!info?.exists) {
    record(section, `${prefix}-canvas-present`, `${prefix}：存在 #scene-canvas`, false, JSON.stringify(info), { severity: 'P1' });
    return null;
  }
  record(section, `${prefix}-canvas-present`, `${prefix}：存在 #scene-canvas`, true, `${info.css.w.toFixed(1)}×${info.css.h.toFixed(1)} CSS px，buffer ${info.buffer.w}×${info.buffer.h}，canvas 数 ${info.canvasCount}`);
  const fits = Math.abs(info.css.w - info.viewport.w) <= 1.5 && Math.abs(info.css.h - info.viewport.h) <= 1.5;
  record(section, `${prefix}-canvas-viewport`, `${prefix}：canvas 尺寸占满视口`, fits,
    `css ${info.css.w.toFixed(1)}×${info.css.h.toFixed(1)} vs viewport ${info.viewport.w}×${info.viewport.h}；buffer ${info.buffer.w}×${info.buffer.h}；dpr ${info.dpr}`);
  record(section, `${prefix}-webgl`, `${prefix}：WebGL2 上下文可用且未丢失`, info.webgl === true && info.glLost === false,
    `webgl=${info.webgl}, contextLost=${info.glLost}, renderer=${info.renderer || 'n/a'}${info.glError ? `, error=${info.glError}` : ''}`);
  if (!(info.buffer.w > 0 && info.buffer.h > 0)) {
    record(section, `${prefix}-buffer`, `${prefix}：WebGL drawing buffer > 0`, false, JSON.stringify(info.buffer), { severity: 'P1' });
  }
  return info;
}

/* ═════════════════════════════════════════════════════════════════════════
 * 输入原语（真实鼠标 / 触摸）
 * ═════════════════════════════════════════════════════════════════════════ */
async function mouseClickAt(x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, pointerType: 'mouse' });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
  await sleep(35);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
  await sleep(140);
}
async function touchTapAt(x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
  await sleep(45);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(160);
}
async function dragAt(x, y, dx, dy, steps = 14) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, pointerType: 'mouse' });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
  for (let i = 1; i <= steps; i += 1) {
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: x + (dx * i) / steps, y: y + (dy * i) / steps,
      button: 'left', buttons: 1, pointerType: 'mouse',
    });
    await sleep(16);
  }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
}
async function wheelAt(x, y, deltaY, count = 3) {
  for (let i = 0; i < count; i += 1) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, modifiers: 0, pointerType: 'mouse' });
    await sleep(110);
  }
}
async function pressKey(key, code, virtualKeyCode) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: virtualKeyCode, nativeVirtualKeyCode: virtualKeyCode });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtualKeyCode, nativeVirtualKeyCode: virtualKeyCode });
  await sleep(140);
}

const CHECKBOX_TARGET_JS = `(() => {
  const el = document.querySelector(sel);
  if (!el) return { missing: true };
  let target = el;
  if (el.matches('input[type=checkbox], input[type=radio]')) {
    const byFor = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null;
    const wrap = el.closest('label');
    const roleSwitch = el.closest('[role="switch"]');
    const candidates = [byFor, wrap, roleSwitch, el.parentElement, el].filter(Boolean);
    const visible = candidates.find((c) => {
      const r = c.getBoundingClientRect();
      const cs = getComputedStyle(c);
      return r.width >= 24 && r.height >= 24 && cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05;
    });
    target = visible || wrap || el;
  }
  if (target.scrollIntoView) target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' });
  const r = target.getBoundingClientRect();
  return { target };
})()`;

async function locate(selector) {
  return evaluate(`(() => {
    const sel = ${JSON.stringify(selector)};
    const el = document.querySelector(sel);
    if (!el) return { missing: true, selector: sel };
    let target = el;
    if (el.matches('input[type=checkbox], input[type=radio]')) {
      const byFor = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null;
      const wrap = el.closest('label');
      const roleSwitch = el.closest('[role="switch"]');
      const candidates = [byFor, wrap, roleSwitch, el.parentElement, el].filter(Boolean);
      const visible = candidates.find((c) => {
        const r = c.getBoundingClientRect();
        const cs = getComputedStyle(c);
        return r.width >= 24 && r.height >= 24 && cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05;
      });
      target = visible || wrap || el;
    }
    // 仅当目标被视口或某个滚动/裁剪祖先裁掉时才滚动，且用 nearest（避免把固定面板整体滚偏）。
    const vw0 = innerWidth, vh0 = innerHeight;
    const r0 = target.getBoundingClientRect();
    let clipped = r0.top < 2 || r0.left < 2 || r0.bottom > vh0 - 2 || r0.right > vw0 - 2;
    if (!clipped) {
      let anc = target.parentElement;
      while (anc && anc !== document.body && anc !== document.documentElement) {
        const acs = getComputedStyle(anc);
        const oy = acs.overflowY, ox = acs.overflowX;
        const clipY = oy === 'auto' || oy === 'scroll' || oy === 'hidden' || oy === 'clip';
        const clipX = ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip';
        if ((clipY || clipX) && anc.id !== 'ui') {
          const ar = anc.getBoundingClientRect();
          if ((clipY && (r0.top < ar.top - 1 || r0.bottom > ar.bottom + 1)) || (clipX && (r0.left < ar.left - 1 || r0.right > ar.right + 1))) { clipped = true; break; }
        }
        anc = anc.parentElement;
      }
    }
    if (clipped && target.scrollIntoView) target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
    const r = target.getBoundingClientRect();
    const cs = getComputedStyle(target);
    const vw = innerWidth, vh = innerHeight;
    const isSelf = (h) => !!h && (h === target || target.contains(h) || el.contains(h) || (h.closest && h.closest('label') === target));
    let cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let hit = document.elementFromPoint(cx, cy);
    const centerHitSelf = isSelf(hit);
    if (!centerHitSelf && r.width > 0 && r.height > 0) {
      // 中心被其它元素遮挡时，在目标矩形内找仍可命中的点（真实用户也能点到这些位置）。
      const candidates = [
        [r.left + r.width * 0.5, r.top + r.height * 0.78],
        [r.left + r.width * 0.5, r.top + r.height * 0.22],
        [r.left + r.width * 0.22, r.top + r.height * 0.5],
        [r.left + r.width * 0.78, r.top + r.height * 0.5],
        [r.left + r.width * 0.5, r.bottom - 3],
        [r.left + r.width * 0.5, r.top + 3],
        [r.left + 6, r.top + r.height * 0.5],
        [r.right - 6, r.top + r.height * 0.5],
      ];
      for (const [px, py] of candidates) {
        const h = document.elementFromPoint(px, py);
        if (isSelf(h)) { cx = px; cy = py; hit = h; break; }
      }
    }
    return {
      missing: false, targetTag: target.tagName, targetId: target.id || '', targetClass: String(target.className || '').slice(0, 60),
      rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      onScreen: cx >= 0 && cy >= 0 && cx < vw && cy < vh && r.width > 0 && r.height > 0,
      display: cs.display, visibility: cs.visibility, opacity: cs.opacity,
      hitSelf: isSelf(hit), centerHitSelf, centerHit: centerHitSelf ? null : (() => { const ch = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return ch ? (ch.tagName + (ch.id ? '#' + ch.id : '') + '.' + String(ch.className || '').slice(0, 40)) : null; })(),
      hit: hit ? (hit.tagName + (hit.id ? '#' + hit.id : '') + '.' + String(hit.className || '').slice(0, 40)) : null,
      x: Math.round(cx), y: Math.round(cy),
      value: el.value ?? null, checked: el.checked ?? null
    };
  })()`);
}
async function jsClick(selector) {
  try {
    const ok = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    return { ok: Boolean(ok) };
  } catch (error) { return { ok: false, reason: safeName(error) }; }
}
async function click(selector, { touch = false } = {}) {
  let info = await locate(selector);
  if (info.missing) return { ok: false, method: 'none', reason: `未找到 ${selector}` };
  await sleep(220);
  info = await locate(selector);
  if (!info.onScreen || info.rect.w < 1 || info.rect.h < 1) {
    const fallback = await jsClick(selector);
    if (fallback.ok) {
      observe(`#${selector.replace(/^#/, '')} 真实点击目标不可见/过小，改用 JS click（rect=${JSON.stringify(info.rect)} onScreen=${info.onScreen}）`);
      return { ok: true, method: 'js-fallback', reason: 'target off-screen/zero-size', info };
    }
    return { ok: false, method: 'none', reason: `目标不可点击（onScreen=${info.onScreen}, rect=${JSON.stringify(info.rect)}），JS click 也失败`, info };
  }
  if (!info.centerHitSelf) {
    observe(`#${selector.replace(/^#/, '')} 中心被 ${info.centerHit || '其它元素'} 覆盖，改点矩形内可命中点 (${info.x},${info.y})（命中 ${info.hit}）`);
  }
  if (touch) await touchTapAt(info.x, info.y);
  else await mouseClickAt(info.x, info.y);
  return {
    ok: true, method: touch ? 'touch' : 'mouse', x: info.x, y: info.y,
    hitSelf: info.hitSelf, centerHitSelf: info.centerHitSelf, align: info.align,
    hit: info.hit, target: `${info.targetTag}${info.targetId ? `#${info.targetId}` : ''}`,
    rect: info.rect,
  };
}
/** 轮询验证谓词直到 timeout（面板 340ms 离场、开关/主题状态更新等可能需要若干帧/定时器）。 */
async function pollVerify(predicate, timeout = 5000, interval = 120) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    let value = false;
    try { value = Boolean(await predicate()); } catch { value = false; }
    if (value) return true;
    await sleep(interval);
  }
  return false;
}
async function act(selector, verify, { touch = false, timeout = 5000, jsFallback = true } = {}) {
  const attempts = [];
  const attempt = async (method, result) => {
    if (!result?.ok) {
      attempts.push({ method, ok: false, reason: result?.reason || 'click 未执行', hit: result?.hit, hitSelf: result?.hitSelf });
      return false;
    }
    const startedAt = Date.now();
    let verified = false;
    try { verified = await pollVerify(verify, timeout); } catch (error) { attempts.push({ method, ok: false, error: safeName(error) }); return false; }
    if (!verified) {
      const after = await panelState().catch(() => null);
      attempts.push({
        method, ok: false, ms: Date.now() - startedAt, hit: result.hit, hitSelf: result.hitSelf,
        after: after ? { open: after.open, collapsed: after.collapsed, visible: after.visible, ratio: after.ratio, body: after.bodyClass, ariaHidden: after.ariaHidden } : null,
      });
      return false;
    }
    attempts.push({
      method, ok: true, ms: Date.now() - startedAt, hit: result.hit, hitSelf: result.hitSelf,
      x: result.x, y: result.y, target: result.target,
    });
    return verified;
  };
  let result = await click(selector, { touch });
  let method = result.method || 'none';
  if (await attempt(method, result)) return { ok: true, method, click: result, attempts };
  if (touch) {
    result = await click(selector, { touch: false });
    method = 'mouse-fallback';
    if (await attempt(method, result)) return { ok: true, method, click: result, attempts };
  }
  if (jsFallback) {
    const fallback = await jsClick(selector);
    method = 'js-fallback';
    if (await attempt(method, fallback)) return { ok: true, method, click: fallback, attempts };
  }
  return { ok: false, method, click: result, attempts };
}
async function readText(id) {
  try {
    return await evaluate(`(() => { const el = document.getElementById(${JSON.stringify(id)}); return el ? (el.textContent || '').replace(/\\s+/g, ' ').trim() : null; })()`);
  } catch { return null; }
}
async function readTexts() {
  try { return await evaluate(TEXTS_EXPR); } catch { return null; }
}
async function setSlider(id, value) {
  try {
    return await evaluate(`(() => {
      const el = document.getElementById(${JSON.stringify(id)});
      if (!el) return { missing: true };
      // 不滚动面板：滑杆通过原生 setter + input/change 驱动，无需滚动；避免把固定 header 滚出视口。
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(String(value))});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { missing: false, value: el.value, min: el.min, max: el.max, step: el.step };
    })()`);
  } catch (error) { return { missing: false, error: safeName(error) }; }
}
async function ensurePanelOpen({ touch = false } = {}) {
  let ps = await panelState();
  if (ps.open) return { ok: true, method: 'already-open', ps };
  const result = await act('#panel-launcher', async () => (await panelState()).open, { touch, timeout: 6000 });
  await sleep(420);
  ps = await panelState();
  return { ok: ps.open, method: result.method, ps };
}
async function clickAtForSelector(selector) {
  const info = await locate(selector);
  if (info.missing) return { missing: true };
  return info;
}

/* ── 主题按钮 ─────────────────────────────────────────────────────────── */
async function themeState() {
  try { return await evaluate(THEME_EXPR); } catch { return null; }
}
function themeButtonIndex(info, id) {
  if (!info?.buttons?.length) return -1;
  const byData = info.buttons.findIndex((b) => b.theme === id);
  if (byData >= 0) return byData;
  const byOrder = THEME_ORDER.indexOf(id);
  return byOrder >= 0 && byOrder < info.buttons.length ? byOrder : -1;
}
const THEME_BUTTONS_JS = `(() => {
  const root = document.querySelector('#themes');
  if (!root) return [];
  let els = [...root.querySelectorAll('button')];
  if (!els.length) els = [...new Set([...root.querySelectorAll('[role="radio"], [data-theme], [data-theme-id]')])];
  return els;
})()`;
async function jsClickTheme(id, index) {
  try {
    const ok = await evaluate(`(() => {
      const root = document.querySelector('#themes');
      if (!root) return false;
      let els = [...root.querySelectorAll('button')];
      if (!els.length) els = [...new Set([...root.querySelectorAll('[role="radio"], [data-theme], [data-theme-id]')])];
      let el = els.find((e) => e.dataset && (e.dataset.theme === ${JSON.stringify(id)}));
      if (!el) el = els[${Number(index)}];
      if (!el) return false;
      el.click();
      return true;
    })()`);
    return { ok: Boolean(ok) };
  } catch { return { ok: false }; }
}
async function clickTheme(id, { touch = false } = {}) {
  const info = await themeState();
  if (!info?.exists) return { ok: false, method: 'none', reason: '#themes 不存在' };
  const index = themeButtonIndex(info, id);
  if (index < 0) return { ok: false, method: 'none', reason: `未找到主题按钮 ${id}` };
  const button = info.buttons[index];
  // 优先用 data-theme 选择器走与其它控件相同的 locate（按需滚动 + 命中检测）。
  let targetInfo = null;
  if (button?.theme) targetInfo = await locate(`#themes [data-theme="${id}"]`).catch(() => null);
  if (!targetInfo || targetInfo.missing) {
    // 退路：临时打标按索引定位（不修改应用文件，仅运行时属性，随后移除）。
    await evaluate(`(() => {
      const root = document.querySelector('#themes');
      if (!root) return false;
      let els = [...root.querySelectorAll('button')];
      if (!els.length) els = [...new Set([...root.querySelectorAll('[role="radio"], [data-theme], [data-theme-id]')])];
      els[${index}]?.setAttribute('data-qa-index', '${index}');
      return true;
    })()`).catch(() => {});
    targetInfo = await locate(`#themes [data-qa-index="${index}"]`).catch(() => null);
    await evaluate(`(() => { document.querySelectorAll('#themes [data-qa-index]').forEach((el) => el.removeAttribute('data-qa-index')); return true; })()`).catch(() => {});
  }
  if (!targetInfo || targetInfo.missing || !targetInfo.onScreen || targetInfo.rect.w < 2 || targetInfo.rect.h < 2) {
    const fallback = await jsClickTheme(id, index);
    return { ok: fallback.ok, method: 'js-fallback', index, reason: '主题按钮不在视口内或尺寸为 0，改用 JS click', targetInfo };
  }
  if (touch) await touchTapAt(targetInfo.x, targetInfo.y); else await mouseClickAt(targetInfo.x, targetInfo.y);
  await sleep(180);
  return {
    ok: true, method: touch ? 'touch' : 'mouse', index, x: targetInfo.x, y: targetInfo.y,
    hit: targetInfo.hit, hitSelf: targetInfo.hitSelf, rect: targetInfo.rect,
  };
}

async function selectTheme(id, { touch = false } = {}) {
  const verify = async (timeout = 6000) => {
    const s = await waitState((st) => st.theme === id, timeout);
    if (!s) return false;
    const info = await themeState();
    const index = themeButtonIndex(info, id);
    const button = info?.buttons?.[index];
    return Boolean(button && button.pressed === 'true');
  };
  let result = await clickTheme(id, { touch });
  if (result.ok && await verify(6000)) return { ...result, ok: true };
  if (touch) {
    result = await clickTheme(id, { touch: false });
    if (result.ok && await verify(5000)) return { ...result, ok: true, method: 'mouse-fallback' };
  }
  const info = await themeState();
  const index = themeButtonIndex(info, id);
  const fallback = await jsClickTheme(id, index);
  if (fallback.ok && await verify(5000)) return { ...result, ok: true, method: 'js-fallback', index };
  return { ...result, ok: false, method: result.method || 'none', index, reason: '点击后 state.theme 未切换或 aria-pressed 未更新' };
}
async function ensureThemesReady({ touch = false } = {}) {
  return ensurePanelOpen({ touch });
}

/* ── 旋转采样 ─────────────────────────────────────────────────────────── */
async function rotationSample(durationMs = 3000, samples = 4) {
  const readings = [];
  const start = Date.now();
  for (let i = 0; i < samples; i += 1) {
    const s = await state();
    if (!s) return null;
    readings.push({ t: (Date.now() - start) / 1000, rot: Number(s.treeRotation), fps: s.fps });
    if (i < samples - 1) await sleep(durationMs / (samples - 1));
  }
  let delta = 0;
  for (let i = 1; i < readings.length; i += 1) {
    let d = readings[i].rot - readings[i - 1].rot;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    delta += d;
  }
  const dt = readings[readings.length - 1].t - readings[0].t;
  return { delta, rate: dt > 0 ? delta / dt : 0, dt, readings };
}

/* ═════════════════════════════════════════════════════════════════════════
 * 静态检查
 * ═════════════════════════════════════════════════════════════════════════ */
async function runStatic() {
  const script = join(ROOT, 'tests', 'static-check.mjs');
  if (!existsSync(script)) {
    observe('未找到 tests/static-check.mjs，跳过静态检查');
    return;
  }
  console.log('\n━━━ [static] 静态完整性检查 ━━━');
  try {
    const result = spawnSync(process.execPath, [script, '--json', '--out', join(QA_DIR, 'static-report.json')], {
      cwd: ROOT, encoding: 'utf8', timeout: 120000, windowsHide: true,
    });
    if (result.error) throw result.error;
    const text = (result.stdout || '').trim();
    if (!text) throw new Error(result.stderr || '静态检查无输出');
    const parsed = JSON.parse(text);
    staticReport = parsed;
    report.static = parsed;
    for (const item of parsed.checks || []) {
      const isFailure = !item.ok;
      if (isFailure || VERBOSE) {
        console.log(`${isFailure ? '✗' : '✓'} [static] ${item.name}${isFailure && item.detail ? ` — ${String(item.detail).slice(0, 320)}` : ''}`);
      }
      checks.push({
        section: 'static', id: `static-${item.id}`, name: item.name, ok: Boolean(item.ok),
        severity: item.severity, blocking: item.blocking ?? item.severity !== 'P2', detail: String(item.detail ?? ''),
      });
    }
    observe(`静态检查：${parsed.summary?.passed ?? '?'}/${parsed.summary?.total ?? '?'} 通过，阻塞失败 ${parsed.summary?.blockingFailures?.length ?? 0}`);
    if (parsed.observations?.length) for (const line of parsed.observations) observe(`静态：${line}`);
  } catch (error) {
    record('static', 'static-check-runnable', '静态检查脚本可运行', false, `错误：${safeName(error)}`, { severity: 'P2' });
  }
}

/* ═════════════════════════════════════════════════════════════════════════
 * 段：intro（默认 URL 真实开场：自然播放计时 + 真实 replay/skip + seekIntro 确定性关键帧 + reduced-motion + 移动端）
 *   关键帧采集使用 Lead 提供的 window.__XMAS__.seekIntro(t, true) 定格（screencast 帧到达滞后，不能作时间标签）；
 *   真实计时 / 跳过 / 重播 / finale 仍走自然播放。
 * ═════════════════════════════════════════════════════════════════════════ */
async function runIntro() {
  const section = 'intro';
  const sectionStart = Date.now();
  const sectionMark = mark();
  await setViewport({ width: 1280, height: 720, mobile: false, touch: false });
  await setReducedMotion('no-preference');
  const url = pageUrl({ quality: 'high', adaptive: '0' });
  report.parameters.intro = {
    url, width: 1280, height: 720, quality: 'high', adaptive: '0',
    note: '自然播放测真实计时/skip/replay/finale；关键帧用 seekIntro(t,true) 定格后 captureScreenshot（screencast 帧到达滞后，不作时间标签）；12.0s 用自然 settled finale 静帧；时间线 layout 9.0–11.4 / total 12.4；截图输出 qa/intro-*.png',
  };
  const seekTo = async (seconds) => {
    const r = await evaluate(`(() => { try { window.__XMAS__.seekIntro(${Number(seconds)}, true); return true; } catch (e) { return String((e && e.message) || e); } })()`);
    if (r !== true) throw new Error(`seekIntro(${seconds}) 失败：${r}`);
    await sleep(seconds >= 9 ? 1200 : 300);
    return { state: await state(), ui: await getIntroUi() };
  };

  /* ── 1) 自然播放：无截图/无 seek 的真实计时 ── */
  const loadMark = mark();
  await navigate(url, 'intro-load', { sampleLoader: false });
  const ready = await waitFor(READY_EXPR, READY_TIMEOUT, 80);
  if (!ready) {
    const debug = await pageDebug();
    record(section, 'intro-ready', '默认 URL 开场页面就绪', false, `超时 ${READY_TIMEOUT}ms；${JSON.stringify(debug).slice(0, 1000)}`, { severity: 'P0' });
    await safeCapture('intro-failed.png', section);
    return;
  }
  let st = await waitIntroState((s) => isIntroPlaying(s), 6000, 40);
  if (!st) st = await state();
  const introStartWall = Date.now() - (Number(st?.introElapsed) || 0) * 1000;
  const startUi = await getIntroUi();
  record(section, 'intro-autoplay', '默认 URL 自动播放开场：playing 时仅 #skip-intro 可见，标题/launcher/replay/hint/corner 隐藏，面板收起',
    Boolean(st && isIntroPlaying(st) && startUi?.skip?.visible && !startUi?.title?.visible && !startUi?.replay?.visible && !startUi?.launcher?.visible && !startUi?.hint?.visible && !startUi?.corner?.visible && !startUi?.panelOpen),
    `state: mode=${st?.introMode}, playing=${st?.introPlaying}, complete=${st?.introComplete}, elapsed=${fmt(st?.introElapsed)}；ui: ${uiSummary(startUi)}`);
  record(section, 'intro-skip-visible', '开场 playing 时 #skip-intro 可见且位于视口内',
    Boolean(startUi?.skip?.visible && inViewport(startUi.skip.rect, 1280, 720, 3)),
    `skip=${JSON.stringify(startUi?.skip?.rect)}, opacity=${startUi?.skip?.opacity}, body=${startUi?.bodyClass}`);

  const samples = [];
  const uiAt = {};
  let lastMode = null;
  let finaleSample = null;
  let finalizingSample = null;
  let timingStuck = false;
  const timingDeadline = Date.now() + 34000;
  while (Date.now() < timingDeadline) {
    const s = await state();
    if (!s) { await sleep(40); continue; }
    const wall = (Date.now() - introStartWall) / 1000;
    const mode = introModeOf(s);
    const sample = {
      wall: +wall.toFixed(2), elapsed: +Number(s.introElapsed || 0).toFixed(2), mode,
      complete: Boolean(s.introComplete), playing: Boolean(s.introPlaying), skipped: Boolean(s.introSkipped),
      layout: +Number(s.layoutProgress || 0).toFixed(2), offX: +Number(s.treeOffsetX || 0).toFixed(2),
      greet: +Number(s.greetingProgress || 0).toFixed(2), fps: s.fps,
    };
    samples.push(sample);
    if (!uiAt.playing && mode === 'playing' && sample.elapsed >= 0.25) {
      uiAt.playing = await getIntroUi();
      uiAt.playingSample = sample;
    }
    if (!uiAt.midFinalizing && mode === 'finalizing' && sample.layout >= 0.35 && sample.layout <= 0.92) {
      uiAt.midFinalizing = await getIntroUi();
      uiAt.midFinalizingSample = sample;
    }
    if (mode !== lastMode) {
      lastMode = mode;
      if (mode === 'finalizing' && !finalizingSample) finalizingSample = sample;
      if ((mode === 'finale' || sample.complete) && !finaleSample) finaleSample = sample;
    }
    if (mode === 'finale' || sample.complete) break;
    await sleep(60);
  }
  if (!finaleSample) {
    const fin = await waitIntroState((s) => isIntroFinale(s), 4000, 60);
    if (fin) finaleSample = { wall: +((Date.now() - introStartWall) / 1000).toFixed(2), elapsed: +Number(fin.introElapsed || 0).toFixed(2), mode: introModeOf(fin), complete: true };
    else timingStuck = true;
  }
  await sleep(520);
  const finaleState = await state();
  const finaleUi = await getIntroUi();
  states.introFinale = finaleState;
  const finalWall = finaleSample?.wall ?? NaN;
  const finalElapsed = finaleSample?.elapsed ?? NaN;
  const wallLag = finalWall - finalElapsed;
  record(section, 'intro-timing', '自然开场按真实时间推进并在 ~11.4s 进入 finale（压缩后 total 12.4s；非 0.05 dt 钳制慢动作）',
    Boolean(!timingStuck && finaleSample && finalWall >= 8.8 && finalWall <= 26 && finalElapsed >= 10.5 && finalElapsed <= 13.0 && wallLag <= 10),
    `introStart→finale：wall=${fmt(finalWall)}s，introElapsed=${fmt(finalElapsed)}s（wall-elapsed=${fmt(wallLag)}s）；finalizing 首帧 wall=${fmt(finalizingSample?.wall)}s/elapsed=${fmt(finalizingSample?.elapsed)}；采样 ${samples.length}；末段 fps≈${samples.slice(-4).map((x) => fmt(x.fps)).join('/')}`);
  if (Number.isFinite(finalWall) && finalWall > 15) {
    observe(`intro 实测 wall=${fmt(finalWall)}s > 15s：SwiftShader 低帧率/并发负载下 rawDt 被钳到 0.25 会略慢（非 dt=0.05 型慢动作）；elapsed=${fmt(finalElapsed)}s`);
  }
  record(section, 'intro-finalizing', 'finalizing 阶段被时间线触发（layout>0 且 finalizing 早于 finale；新时间线约 9.0s 起）',
    Boolean(finalizingSample && finalizingSample.elapsed >= 8.7 && finalizingSample.elapsed <= 10.8 && (!finaleSample || finalizingSample.elapsed <= finaleSample.elapsed)),
    finalizingSample ? `finalizing: wall=${fmt(finalizingSample.wall)}s, elapsed=${fmt(finalizingSample.elapsed)}s, layout=${finalizingSample.layout}, offX=${finalizingSample.offX}` : '未采样到 finalizing 状态');

  /* ── 2) 自然开场各阶段 UI + finale 状态/布局/静帧 ── */
  const playUi = uiAt.playing || startUi;
  record(section, 'intro-playing-ui', 'playing 阶段：标题/launcher/replay/hint/corner 隐藏，仅 skip 可见，面板关闭',
    Boolean(playUi && playUi.skip?.visible && !playUi.title?.visible && !playUi.replay?.visible && !playUi.launcher?.visible && !playUi.hint?.visible && !playUi.corner?.visible && !playUi.panelOpen),
    `elapsed=${fmt(uiAt.playingSample?.elapsed)}；${uiSummary(playUi)}`);
  if (uiAt.midFinalizing) {
    const mf = uiAt.midFinalizing;
    const ms = uiAt.midFinalizingSample;
    record(section, 'intro-finalizing-ui', 'finalizing 阶段：标题可见、skip 隐藏、launcher/replay/hint/corner 仍隐藏、树正在右移',
      Boolean(mf.title?.visible && !mf.skip?.visible && !mf.replay?.visible && !mf.launcher?.visible && !mf.hint?.visible && !mf.corner?.visible && !mf.panelOpen && ms && ms.offX > 0.15 && ms.offX < 5.0),
      `layout=${ms?.layout}, treeOffsetX=${ms?.offX}, elapsed=${ms?.elapsed}；${uiSummary(mf)}`);
  } else {
    observe('自然采样未捕获 finalizing 中间态（layout 0.35–0.92）；由 seek 定格 9.8s/10.6s 的断言覆盖');
  }
  const finaleOverlaps = overlapProblems(finaleUi, [['title', 'replay'], ['title', 'launcher'], ['replay', 'launcher'], ['title', 'hint'], ['title', 'corner'], ['hint', 'corner']]);
  const finaleWithin = ['title', 'h1', 'replay', 'launcher', 'hint', 'corner'].every((key) => !finaleUi?.[key]?.visible || inViewport(finaleUi[key].rect, 1280, 720, 3));
  const finaleOverflowOk = Boolean(finaleUi?.scroll && finaleUi.scroll.htmlW <= 1281 && finaleUi.scroll.htmlH <= 721 && finaleUi.scroll.bodyW <= 1281 && finaleUi.scroll.bodyH <= 721);
  record(section, 'intro-finale-ui', 'finale：标题/launcher/replay/hint/corner 可见；skip 隐藏；面板收起；无 DOM 重叠、无溢出、均在视口内',
    Boolean(finaleUi?.title?.visible && finaleUi?.h1?.visible && !finaleUi?.skip?.visible && finaleUi?.replay?.visible && finaleUi?.launcher?.visible && finaleUi?.hint?.visible && finaleUi?.corner?.visible && !finaleUi?.panelOpen && finaleOverlaps.length === 0 && finaleWithin && finaleOverflowOk),
    `ui: ${uiSummary(finaleUi)}；overlaps=${finaleOverlaps.join(',') || '无'}；within=${finaleWithin}；overflowOk=${finaleOverflowOk}`);
  record(section, 'intro-finale-title', 'finale 标题「星光粒子圣诞树」可见、完整、位于左上',
    Boolean(finaleUi?.title?.visible && finaleUi?.h1?.visible && String((await evaluate(TITLE_EXPR).catch(() => null))?.h1 || '').includes('星光粒子圣诞树')),
    `title rect=${JSON.stringify(finaleUi?.title?.rect)}, h1 rect=${JSON.stringify(finaleUi?.h1?.rect)}`);
  record(section, 'intro-finale-state', 'finale 状态：introComplete、introMode=finale、introSkipped=false、layoutProgress=1、treeOffsetX≈4.9、greetingProgress=1',
    Boolean(finaleState && finaleState.introComplete === true && introModeOf(finaleState) === 'finale' && finaleState.introSkipped === false && Number(finaleState.layoutProgress) >= 0.999 && Math.abs(Number(finaleState.treeOffsetX) - 4.9) <= 0.4 && Number(finaleState.greetingProgress) >= 0.999),
    `${snap(finaleState)}；treeOffsetX=${fmt(finaleState?.treeOffsetX)}，greetingProgress=${fmt(finaleState?.greetingProgress)}`);
  const titleRight = finaleUi?.title?.rect ? finaleUi.title.rect.x + finaleUi.title.rect.w : NaN;
  record(section, 'intro-finale-layout', '落款双栏：标题在左、树右移（标题右缘 < 树中心 64% 屏宽 - 40px）',
    Boolean(Number.isFinite(titleRight) && titleRight < 1280 * 0.64 - 40 && Math.abs(Number(finaleState?.treeOffsetX) - 4.9) <= 0.4),
    `title.x+w=${fmt(titleRight)}px，树中心≈${(1280 * 0.64).toFixed(0)}px，treeOffsetX=${fmt(finaleState?.treeOffsetX)}`);
  const finaleShot = await capture('intro-17-12.0s-finale.png', {
    section, expected: { width: 1280, height: 720 },
    meta: { introElapsed: Number(finaleState?.introElapsed ?? NaN), targetT: 12.0, phase: 'finale', captureMethod: 'Page.captureScreenshot(finale settled)' },
  });
  introFrameCheck(section, 'intro-finale-non-black', '12.0s finale 画面非全黑', finaleShot.stats);
  treeBodyCheck(section, 'intro-finale-tree', '12.0s finale 树体已渲染且位于右侧（树冠区域暖金/亮部）', finaleShot.stats, { expectWarm: true });
  regionCheck(section, 'intro-finale-greeting', '12.0s finale 左侧出现粒子祝福语（introGreeting 区域亮部/暖金启发式，配合目检）', finaleShot.stats?.regions?.introGreeting, { minBright: 0.015, minWarm: 0.006, severity: 'P1', regionName: 'introGreeting' });
  recordClean(section, 'intro-natural-clean', '自然开场（加载→计时→finale 静帧）无 console.error / pageerror / 404 / 网络失败', loadMark);

  /* ── 3) 真实点击 replay → 真实点击 skip（playing→finale）→ 真实点击 replay 再入 playing ── */
  const replayMark = mark();
  const replay1 = await act('#replay-intro', async () => {
    const s = await state(); const u = await getIntroUi();
    return Boolean(s && isIntroPlaying(s) && s.introSkipped === false && Math.abs(Number(s.treeOffsetX)) < 0.05 && Number(s.greetingProgress) < 0.05 && u?.skip?.visible && !u?.title?.visible && !u?.panelOpen && !u?.replay?.visible && !u?.launcher?.visible);
  }, { timeout: 6000 });
  await sleep(550);
  const replayState = await state();
  const replayUi = await getIntroUi();
  record(section, 'intro-replay-restart', '真实点击 #replay-intro 从 finale 重启：进入 playing、introSkipped=false、标题隐藏、树回中、祝福语归零、面板关闭、skip 出现、launcher/replay 隐藏',
    Boolean(replay1.ok && replayState && isIntroPlaying(replayState) && replayState.introSkipped === false && Math.abs(Number(replayState.treeOffsetX)) < 0.05 && Number(replayState.greetingProgress) < 0.05 && replayUi?.skip?.visible && !replayUi?.title?.visible && !replayUi?.panelOpen && !replayUi?.replay?.visible && !replayUi?.launcher?.visible),
    `click=${replay1.method}, hit=${replay1.click?.hit || 'n/a'}, hitSelf=${replay1.click?.hitSelf}；state: ${snap(replayState)}；ui: ${uiSummary(replayUi)}`);
  const preSkip = await state();
  const preSkipUi = await getIntroUi();
  const skipClick = await click('#skip-intro');
  const skipT0 = Date.now();
  const afterSkipRaw = await waitIntroState((s) => isIntroFinale(s) && s.introSkipped === true, 5000, 40);
  const skipLatency = (Date.now() - skipT0) / 1000;
  await sleep(650);
  const skipState = await state();
  const skipUi = await getIntroUi();
  const skipOverlaps = overlapProblems(skipUi, [['title', 'replay'], ['title', 'launcher'], ['replay', 'launcher'], ['title', 'hint'], ['title', 'corner'], ['hint', 'corner']]);
  record(section, 'intro-skip', 'playing 中真实点击 #skip-intro 立即落到 finale（introSkipped=true、introComplete=true、introMode=finale）',
    Boolean(replay1.ok && preSkipUi?.skip?.visible && isIntroPlaying(preSkip) && skipClick.ok && afterSkipRaw && skipState?.introComplete === true && skipState?.introSkipped === true && introModeOf(skipState) === 'finale' && skipLatency <= 2.0),
    `preSkip: mode=${preSkip?.introMode}, elapsed=${fmt(preSkip?.introElapsed)}, skip=${preSkipUi?.skip?.visible}；skipClick: hit=${skipClick.hit || 'n/a'}, hitSelf=${skipClick.hitSelf}；skip→finale 延迟=${skipLatency.toFixed(2)}s；state=${snap(skipState)}`);
  record(section, 'intro-skip-ui', 'skip 后 UI：标题/launcher/replay/hint/corner 可见、skip 隐藏、面板收起、树右移、祝福语完成、无重叠',
    Boolean(skipUi?.title?.visible && !skipUi?.skip?.visible && skipUi?.replay?.visible && skipUi?.launcher?.visible && skipUi?.hint?.visible && skipUi?.corner?.visible && !skipUi?.panelOpen && Math.abs(Number(skipState?.treeOffsetX) - 4.9) <= 0.4 && Number(skipState?.greetingProgress) >= 0.999 && skipOverlaps.length === 0),
    `ui: ${uiSummary(skipUi)}；overlaps=${skipOverlaps.join(',') || '无'}；treeOffsetX=${fmt(skipState?.treeOffsetX)}, greeting=${fmt(skipState?.greetingProgress)}`);
  recordClean(section, 'intro-skip-clean', 'replay + skip 过程无 console.error / pageerror / 404 / 网络失败', replayMark);

  const replay2 = await act('#replay-intro', async () => {
    const s = await state(); const u = await getIntroUi();
    return Boolean(s && isIntroPlaying(s) && s.introSkipped === false && Math.abs(Number(s.treeOffsetX)) < 0.05 && Number(s.greetingProgress) < 0.05 && u?.skip?.visible && !u?.title?.visible && !u?.panelOpen);
  }, { timeout: 6000 });
  record(section, 'intro-replay-after-skip', 'skip 后再次真实点击 replay：从 finale 重新开始 playing（标题隐藏、树回中、skip 出现）', Boolean(replay2.ok), `method=${replay2.method}, hit=${replay2.click?.hit || 'n/a'}, hitSelf=${replay2.click?.hitSelf}`);

  /* ── 4) seekIntro 确定性关键帧（16 个定格 + 12.0 自然 settled finale；新时间线 layout 9.0–11.4 / total 12.4） ── */
  const seekMark = mark();
  await evaluate(`window.__XMAS__.seekIntro(0.5, true)`);
  await sleep(300);
  const seekFirst = await state();
  const seekFirstUi = await getIntroUi();
  await sleep(700);
  const seekFirstLater = await state();
  record(section, 'intro-seek-paused', 'seekIntro(t,true) 定格并暂停：introPaused=true、introPlaying=false、introElapsed 在等待期间不变；skip 可见、标题/launcher/replay 隐藏、面板收起',
    Boolean(seekFirst && seekFirst.introPaused === true && seekFirst.introPlaying === false && Math.abs(Number(seekFirst.introElapsed) - 0.5) <= 0.02 && seekFirstLater && Math.abs(Number(seekFirstLater.introElapsed) - Number(seekFirst.introElapsed)) <= 0.01 && seekFirstUi?.skip?.visible && !seekFirstUi?.title?.visible && !seekFirstUi?.replay?.visible && !seekFirstUi?.launcher?.visible && !seekFirstUi?.panelOpen),
    `state=${JSON.stringify({ elapsed: seekFirst?.introElapsed, mode: seekFirst?.introMode, playing: seekFirst?.introPlaying, paused: seekFirst?.introPaused })}；700ms 后 elapsed=${fmt(seekFirstLater?.introElapsed)}；ui: ${uiSummary(seekFirstUi)}`);

  const seekTargets = INTRO_TARGETS.filter((target) => target.t !== 12.0);
  const coverage = [{ t: 12.0, name: INTRO_TARGETS.find((x) => x.t === 12.0)?.name, actual: Number(finaleState?.introElapsed ?? NaN), delta: 0, source: 'natural settled finale' }];
  const seekShots = [];
  for (const target of seekTargets) {
    const { state: s, ui: u } = await seekTo(target.t);
    const shot = await capture(target.name, {
      section, expected: { width: 1280, height: 720 },
      meta: { targetT: target.t, introElapsed: Number(s?.introElapsed ?? NaN), phase: target.phase, captureMethod: 'Page.captureScreenshot(seekIntro paused)' },
    });
    seekShots.push({ target, state: s, ui: u, shot });
    coverage.push({ t: target.t, name: target.name, actual: Number(s?.introElapsed ?? NaN), delta: +(Number(s?.introElapsed ?? NaN) - target.t).toFixed(2), source: 'seekIntro' });
    if (target.t === 9.8 || target.t === 10.6) {
      const offOk = Number(s?.treeOffsetX) > 0.15 && Number(s?.treeOffsetX) < 4.95;
      const layoutMid = Number(s?.layoutProgress) > 0 && Number(s?.layoutProgress) < 1;
      record(section, `intro-finalizing-${target.t}`, `seek ${target.t}s（finalizing）：标题可见、skip/launcher/replay/hint/corner 隐藏、面板收起、layoutProgress∈(0,1)、树右移中`,
        Boolean(introModeOf(s) === 'finalizing' && layoutMid && offOk && u?.title?.visible && !u?.skip?.visible && !u?.replay?.visible && !u?.launcher?.visible && !u?.hint?.visible && !u?.corner?.visible && !u?.panelOpen),
        `state=${JSON.stringify({ mode: s?.introMode, elapsed: s?.introElapsed, layout: s?.layoutProgress, offX: s?.treeOffsetX, greet: s?.greetingProgress, playing: s?.introPlaying, paused: s?.introPaused })}；ui: ${uiSummary(u)}`);
    }
    if (target.t === 11.8) {
      record(section, 'intro-seek-11.8-finale', 'seek 11.8s（layout 完成后）：introMode=finale、layout=1、offX≈4.9、greet=1、标题/launcher/replay/hint/corner 可见、skip 隐藏、面板收起、暂停态',
        Boolean(introModeOf(s) === 'finale' && s?.introPaused === true && Number(s?.layoutProgress) >= 0.999 && Math.abs(Number(s?.treeOffsetX) - 4.9) <= 0.4 && Number(s?.greetingProgress) >= 0.999 && u?.title?.visible && !u?.skip?.visible && u?.replay?.visible && u?.launcher?.visible && u?.hint?.visible && u?.corner?.visible && !u?.panelOpen),
        `state=${JSON.stringify({ elapsed: s?.introElapsed, mode: s?.introMode, paused: s?.introPaused, offX: s?.treeOffsetX, greet: s?.greetingProgress })}；ui: ${uiSummary(u)}`);
    }
    if ([0.5, 1.0, 2.2, 5.6, 7.2, 7.85, 8.4].includes(target.t)) {
      record(section, `intro-seek-state-${target.t}`, `seek ${target.t}s：introElapsed≈${target.t}、introPaused=true、introPlaying=false、mode=playing`,
        Boolean(s && s.introPaused === true && s.introPlaying === false && Math.abs(Number(s.introElapsed) - target.t) <= 0.03 && introModeOf(s) === 'playing'),
        `state=${JSON.stringify({ elapsed: s?.introElapsed, mode: s?.introMode, paused: s?.introPaused, offX: s?.treeOffsetX, greet: s?.greetingProgress })}`);
    }
  }
  // 额外目检证据帧（不参与必需清单；对应参考视频/新节奏关键阶段）
  for (const t of [0.3, 2.6, 3.6, 4.1, 6.1, 7.5, 8.1, 9.5, 11.0]) {
    const { state: s } = await seekTo(t);
    await saveImage(`intro-extra-${t.toFixed(2)}s.png`, (await grab()).buffer, {
      section, expected: { width: 1280, height: 720 },
      meta: { targetT: t, introElapsed: Number(s?.introElapsed ?? NaN), phase: 'extra-review', captureMethod: 'Page.captureScreenshot(seekIntro paused)' },
    });
  }
  // 恢复自然播放到 finale（验证 resumeIntro）
  const resumeFrom = await state();
  await evaluate('window.__XMAS__.resumeIntro()');
  const resumedFinale = await waitIntroState((s) => isIntroFinale(s) && s.introPaused !== true, 6000, 80);
  const resumeState = await state();
  record(section, 'intro-seek-resume', 'seek 定格后调用 resumeIntro() 可自然播到 finale（introPaused=false、introComplete=true、introMode=finale）',
    Boolean(resumedFinale && resumeState && resumeState.introPaused === false && resumeState.introComplete === true && introModeOf(resumeState) === 'finale'),
    `resume 前 elapsed=${fmt(resumeFrom?.introElapsed)}/mode=${resumeFrom?.introMode}/paused=${resumeFrom?.introPaused}；resume 后 ${snap(resumeState)}`);

  const missingFrames = coverage.filter((c) => !Number.isFinite(c.actual) || !Number.isFinite(c.delta));
  const maxDelta = coverage.reduce((acc, c) => Math.max(acc, Math.abs(Number(c.delta) || 0)), 0);
  const badDelta = coverage.filter((c) => Number.isFinite(c.delta) && Math.abs(c.delta) > 0.15);
  record(section, 'intro-keyframe-coverage', '关键帧 17 张齐全（0.5–12.0s；16 张 seek 定格 + 12.0 自然 settled finale），seek 时间误差 ≤0.15s',
    Boolean(missingFrames.length === 0 && badDelta.length === 0 && seekShots.length === 16),
    `覆盖 ${coverage.length - missingFrames.length}/${coverage.length}；最大 |Δ|=${maxDelta.toFixed(2)}s；明细：${coverage.map((c) => `${c.t}s→${Number.isFinite(c.actual) ? Number(c.actual).toFixed(2) + 's' : '缺失'}(${c.source})`).join(', ')}`);

  // 每帧非黑
  for (const target of INTRO_TARGETS) {
    const stats = target.t === 12.0 ? finaleShot.stats : seekShots.find((x) => x.target.t === target.t)?.shot?.stats;
    introFrameCheck(section, `intro-frame-${target.key}`, `${target.t}s 关键帧（${target.phase}）非全黑`, stats);
  }
  // 阶段内容启发式（seek 帧；区域阈值按 1280×720 high 实测校准；新时间线 layout 9.0–11.4）
  const statsAt = (t) => (t === 12.0 ? finaleShot.stats : seekShots.find((x) => x.target.t === t)?.shot?.stats);
  const st05 = statsAt(0.5);
  const st10 = statsAt(1.0); const st16 = statsAt(1.6);
  const st22 = statsAt(2.2);
  const st34 = statsAt(3.4); const st42 = statsAt(4.2); const st48 = statsAt(4.8);
  const st56 = statsAt(5.6); const st72 = statsAt(7.2); const st785 = statsAt(7.85); const st84 = statsAt(8.4);
  const st118 = statsAt(11.8);
  record(section, 'intro-stage-early-orbit', '开场 0.5s 帧已有星轨/中心光核（参考/计划 0.5s 第一眼内容）',
    Boolean(st05 && st05.regions.introCenter.brightFrac >= 0.03 && st05.regions.introCenter.meanLuma >= 45),
    st05 ? `0.5s: introCenter bright=${(st05.regions.introCenter.brightFrac * 100).toFixed(1)}%, mean=${st05.regions.introCenter.meanLuma}（阈值 bright≥3%, mean≥45）；整帧 mean=${st05.meanLuma}，bright=${(st05.brightFrac * 100).toFixed(2)}%` : '缺少 0.5s 帧');
  record(section, 'intro-stage-orbit-core', '1.0–1.6s：星轨/中心光核/竖光束出现（中心区域高亮）',
    Boolean((st10 && st10.regions.introCenter.brightFrac >= 0.5 && st10.regions.introCenter.meanLuma >= 90) || (st16 && st16.regions.introCenter.brightFrac >= 0.5 && st16.regions.introCenter.meanLuma >= 90)),
    `1.0s: center bright=${st10 ? (st10.regions.introCenter.brightFrac * 100).toFixed(1) : '?'}% mean=${st10?.regions?.introCenter?.meanLuma}；1.6s: bright=${st16 ? (st16.regions.introCenter.brightFrac * 100).toFixed(1) : '?'}% mean=${st16?.regions?.introCenter?.meanLuma}`);
  record(section, 'intro-stage-ground', '1.6–2.2s：地面蓝白光池/涟漪亮起（introGround 区域明显变亮）',
    Boolean(st22 && st22.regions.introGround.meanLuma >= 90 && st22.regions.introGround.brightFrac >= 0.5),
    `1.6s: ground mean=${st16?.regions?.introGround?.meanLuma} bright=${st16 ? (st16.regions.introGround.brightFrac * 100).toFixed(1) : '?'}%；2.2s: mean=${st22?.regions?.introGround?.meanLuma} bright=${st22 ? (st22.regions.introGround.brightFrac * 100).toFixed(1) : '?'}%`);
  record(section, 'intro-stage-vortex', '3.4–4.8s：侧向粒子云/旋涡阶段有大量粒子（树冠中区亮部；弧线观感由目检判断）',
    Boolean(st34 && st42 && st48 && st42.regions.introTree.brightFrac >= 0.12 && st48.regions.introTree.brightFrac >= 0.12 && st48.regions.introTree.meanLuma >= 45),
    `3.4s: introTree bright=${st34 ? (st34.regions.introTree.brightFrac * 100).toFixed(1) : '?'}% mean=${st34?.regions?.introTree?.meanLuma}；4.2s: bright=${st42 ? (st42.regions.introTree.brightFrac * 100).toFixed(1) : '?'}% mean=${st42?.regions?.introTree?.meanLuma}；4.8s: bright=${st48 ? (st48.regions.introTree.brightFrac * 100).toFixed(1) : '?'}% mean=${st48?.regions?.introTree?.meanLuma}`);
  record(section, 'intro-stage-tree-56', '5.6s：树体大部分成形（树冠区域亮部/暖金；聚拢提前到 3.2–6.8s 后应已可辨树形）',
    Boolean(st56 && st56.regions.introTree.brightFrac >= 0.6 && st56.regions.introTree.warmFrac >= 0.15),
    st56 ? `5.6s: introTree bright=${(st56.regions.introTree.brightFrac * 100).toFixed(1)}% warm=${(st56.regions.introTree.warmFrac * 100).toFixed(1)}% mean=${st56.regions.introTree.meanLuma}（阈值 bright≥60%, warm≥15%）` : '缺少 5.6s 帧');
  record(section, 'intro-stage-burst', '7.85s 爆闪峰值：明显亮于 7.2s（meanLuma ≥1.5×7.2s 且亮部 ≥35%）',
    Boolean(st785 && st72 && st785.meanLuma >= st72.meanLuma * 1.5 && st785.brightFrac >= 0.35),
    st785 ? `7.85s: meanLuma=${st785.meanLuma}（7.2s=${st72?.meanLuma}，${st72 ? (st785.meanLuma / st72.meanLuma).toFixed(2) : '?'}×），bright=${(st785.brightFrac * 100).toFixed(1)}%；center=${(st785.regions.introCenter.brightFrac * 100).toFixed(0)}%/mean ${st785.regions.introCenter.meanLuma}` : '缺少 7.85s 帧');
  record(section, 'intro-stage-tree', '7.2s / 8.4s（居中成品展示）与 11.8s（落款完成）树体成形并稳定展示（树冠区域暖金/亮部）',
    Boolean(st72 && st84 && st118 && st72.regions.introTree.warmFrac >= 0.08 && st72.regions.introTree.brightFrac >= 0.35 && st84.regions.introTree.warmFrac >= 0.08 && st118.regions.introTree.warmFrac >= 0.08 && st118.regions.introTree.brightFrac >= 0.30),
    `7.2s: introTree warm=${st72 ? (st72.regions.introTree.warmFrac * 100).toFixed(1) : '?'}% bright=${st72 ? (st72.regions.introTree.brightFrac * 100).toFixed(1) : '?'}%；8.4s: warm=${st84 ? (st84.regions.introTree.warmFrac * 100).toFixed(1) : '?'}% bright=${st84 ? (st84.regions.introTree.brightFrac * 100).toFixed(1) : '?'}%；11.8s: warm=${st118 ? (st118.regions.introTree.warmFrac * 100).toFixed(1) : '?'}% bright=${st118 ? (st118.regions.introTree.brightFrac * 100).toFixed(1) : '?'}%`);
  recordClean(section, 'intro-seek-clean', 'replay/seek/关键帧采集过程无 console.error / pageerror / 404 / 网络失败', seekMark);

  /* ── 5) reduced-motion 直达 finale ── */
  const rmMark = mark();
  await setViewport({ width: 1440, height: 900, mobile: false, touch: false });
  await setReducedMotion('reduce');
  report.parameters.introReduced = { url: pageUrl({ quality: 'low', adaptive: '0' }), prefersReducedMotion: 'reduce', width: 1440, height: 900 };
  await navigate(pageUrl({ quality: 'low', adaptive: '0' }), 'intro-reduced-motion', { sampleLoader: false });
  const rmReady = await waitFor(READY_EXPR, READY_TIMEOUT, 120);
  await sleep(900);
  const rmState = await state();
  const rmUi = await getIntroUi();
  states.introReducedMotion = rmState;
  record(section, 'intro-reduced-motion', 'prefers-reduced-motion: reduce 时直达 finale（不播放开场）且 autoRotate=false；标题/launcher/replay 可见、skip 隐藏、面板收起',
    Boolean(rmReady && rmState && rmState.introComplete === true && introModeOf(rmState) === 'finale' && rmState.introSkipped === true && rmState.introPlaying === false && rmState.autoRotate === false && rmUi?.title?.visible && !rmUi?.skip?.visible && rmUi?.replay?.visible && rmUi?.launcher?.visible && !rmUi?.panelOpen && Math.abs(Number(rmState.treeOffsetX) - 4.9) <= 0.4 && Number(rmState.greetingProgress) >= 0.999),
    `ready=${Boolean(rmReady)}；state=${snap(rmState)}；ui: ${uiSummary(rmUi)}`);
  const rmShot = await capture('intro-reduced-motion.png', { section, expected: { width: 1440, height: 900 }, meta: { captureMethod: 'Page.captureScreenshot(reduced-motion finale)' } });
  nonBlackCheck(section, 'intro-reduced-motion-non-black', 'reduced-motion 直达 finale 画面非全黑', rmShot.stats);
  treeBodyCheck(section, 'intro-reduced-motion-tree', 'reduced-motion finale 树体已渲染（树冠区域暖金/亮部）', rmShot.stats, { expectWarm: true });
  regionCheck(section, 'intro-reduced-motion-greeting', 'reduced-motion finale 左侧出现粒子祝福语（区域启发式）', rmShot.stats?.regions?.introGreeting, { minBright: 0.015, minWarm: 0.006, severity: 'P2', regionName: 'introGreeting' });
  recordClean(section, 'intro-reduced-motion-clean', 'reduced-motion 加载无 console.error / pageerror / 404 / 网络失败', rmMark);
  await setReducedMotion('no-preference');

  /* ── 6) 移动端 390×844 真实开场：seek 定格 playing 截图 → resume → 真实触摸 skip → finale ── */
  const mobileMark = mark();
  await setViewport({ width: 390, height: 844, mobile: true, touch: true });
  await setReducedMotion('no-preference');
  report.parameters.introMobile = { url: pageUrl({ quality: 'high', adaptive: '0' }), width: 390, height: 844, touch: true, note: 'playing 截图用 seekIntro(1.4) 定格；skip 用真实触摸' };
  await navigate(pageUrl({ quality: 'high', adaptive: '0' }), 'intro-mobile-load', { sampleLoader: false });
  const mReady = await waitFor(READY_EXPR, READY_TIMEOUT, 80);
  let mst = await waitIntroState((s) => isIntroPlaying(s), 6000, 40);
  if (!mst) mst = await state();
  const mInitialUi = await getIntroUi();
  if (mst && isIntroPlaying(mst) && mInitialUi?.skip?.visible) {
    await seekTo(1.4);
  }
  const mPlayState = await state();
  const mPlayUi = await getIntroUi();
  const mPlayShot = await capture('mobile-intro-01-playing.png', {
    section, expected: { width: 390, height: 844 },
    meta: { targetT: 1.4, introElapsed: Number(mPlayState?.introElapsed ?? NaN), phase: 'playing', captureMethod: 'Page.captureScreenshot(seekIntro paused)' },
  });
  nonBlackCheck(section, 'mobile-intro-playing-non-black', '移动端 intro playing 画面非全黑', mPlayShot.stats);
  record(section, 'mobile-intro-playing', '移动端开场 playing（seek 定格 1.4s）：skip 可见且在视口内；标题/launcher/replay/hint/corner 隐藏；面板收起；无溢出',
    Boolean(mReady && mPlayState && introModeOf(mPlayState) === 'playing' && mPlayState.introPaused === true && Math.abs(Number(mPlayState.introElapsed) - 1.4) <= 0.05 && mPlayUi?.skip?.visible && inViewport(mPlayUi.skip.rect, 390, 844, 3) && !mPlayUi?.title?.visible && !mPlayUi?.replay?.visible && !mPlayUi?.launcher?.visible && !mPlayUi?.hint?.visible && !mPlayUi?.corner?.visible && !mPlayUi?.panelOpen && mPlayUi?.scroll && mPlayUi.scroll.htmlW <= 391 && mPlayUi.scroll.htmlH <= 845),
    `state: ${JSON.stringify({ elapsed: mPlayState?.introElapsed, mode: mPlayState?.introMode, playing: mPlayState?.introPlaying, paused: mPlayState?.introPaused })}；ui: ${uiSummary(mPlayUi)}；skip=${JSON.stringify(mPlayUi?.skip?.rect)}`);
  await evaluate('window.__XMAS__.resumeIntro()');
  await sleep(420);
  const mPreSkip = await state();
  const mPreSkipUi = await getIntroUi();
  const mSkip = await click('#skip-intro', { touch: true });
  const mSkipT0 = Date.now();
  const mAfter = await waitIntroState((s) => isIntroFinale(s) && s.introSkipped === true, 5000, 40);
  const mSkipLatency = (Date.now() - mSkipT0) / 1000;
  await sleep(700);
  const mFinal = await state();
  const mUi = await getIntroUi();
  const mOverlaps = overlapProblems(mUi, [['title', 'replay'], ['title', 'launcher'], ['replay', 'launcher'], ['title', 'hint'], ['title', 'corner'], ['hint', 'corner']]);
  const mWithin = ['title', 'h1', 'replay', 'launcher', 'hint'].every((key) => !mUi?.[key]?.visible || inViewport(mUi[key].rect, 390, 844, 3));
  const mOverflow = Boolean(mUi?.scroll && mUi.scroll.htmlW <= 391 && mUi.scroll.htmlH <= 845 && mUi.scroll.bodyW <= 391 && mUi.scroll.bodyH <= 845);
  record(section, 'mobile-intro-skip', '移动端真实触摸 #skip-intro：playing → finale（introSkipped=true；标题/launcher/replay/hint 出现、skip 隐藏、面板收起、树保持居中且更小（cameraDistance≈41.5）、祝福语完成）',
    Boolean(mPreSkipUi?.skip?.visible && isIntroPlaying(mPreSkip) && mSkip.ok && mAfter && mFinal?.introComplete === true && mFinal?.introSkipped === true && introModeOf(mFinal) === 'finale' && mUi?.title?.visible && mUi?.h1?.visible && !mUi?.skip?.visible && mUi?.replay?.visible && mUi?.launcher?.visible && mUi?.hint?.visible && !mUi?.panelOpen && Math.abs(Number(mFinal?.treeOffsetX)) <= 0.1 && Number(mFinal?.greetingProgress) >= 0.999 && Number(mFinal?.cameraDistance) >= 39.5 && Number(mFinal?.cameraDistance) <= 44 && mSkipLatency <= 2.0),
    `preSkip: mode=${mPreSkip?.introMode}, elapsed=${fmt(mPreSkip?.introElapsed)}, skip=${mPreSkipUi?.skip?.visible}；skipClick: hit=${mSkip.hit || 'n/a'}, hitSelf=${mSkip.hitSelf}；延迟=${mSkipLatency.toFixed(2)}s；state=${snap(mFinal)}；ui: ${uiSummary(mUi)}`);
  record(section, 'mobile-intro-layout', '移动端 finale：标题/launcher/replay/hint 不重叠且在视口内、无滚动溢出；标题可读',
    Boolean(mWithin && mOverlaps.length === 0 && mOverflow && mUi?.h1?.visible),
    `overlaps=${mOverlaps.join(',') || '无'}；within=${mWithin}；overflowOk=${mOverflow}；rects: title=${JSON.stringify(mUi?.title?.rect)}, launcher=${JSON.stringify(mUi?.launcher?.rect)}, replay=${JSON.stringify(mUi?.replay?.rect)}, hint=${JSON.stringify(mUi?.hint?.rect)}, corner=${JSON.stringify(mUi?.corner?.rect)}`);
  const mFinalShot = await capture('mobile-intro-02-finale.png', { section, expected: { width: 390, height: 844 }, meta: { captureMethod: 'Page.captureScreenshot(mobile finale settled)' } });
  nonBlackCheck(section, 'mobile-intro-finale-non-black', '移动端 intro finale 画面非全黑', mFinalShot.stats);
  treeBodyCheck(section, 'mobile-intro-finale-tree', '移动端 intro finale 树体已渲染（居中；树冠区域暖金/亮部启发式）', mFinalShot.stats, { expectWarm: true, mobile: true });
  record(section, 'mobile-intro-scale', '移动端 intro finale：相机距离≈41.5（fitWidth 13.2，树约缩小 10%）、树冠区域清晰、祝福语带暖金粒子存在',
    Boolean(mFinal && Number(mFinal.cameraDistance) >= 39.5 && Number(mFinal.cameraDistance) <= 44 && mFinalShot.stats && mFinalShot.stats.regions.mobileTree.brightFrac >= 0.2 && mFinalShot.stats.regions.mobileGreeting.warmFrac >= 0.004),
    `cameraDistance=${fmt(mFinal?.cameraDistance)}；mobileTree bright=${mFinalShot.stats ? (mFinalShot.stats.regions.mobileTree.brightFrac * 100).toFixed(1) : '?'}% warm=${mFinalShot.stats ? (mFinalShot.stats.regions.mobileTree.warmFrac * 100).toFixed(1) : '?'}%；mobileGreeting bright=${mFinalShot.stats ? (mFinalShot.stats.regions.mobileGreeting.brightFrac * 100).toFixed(2) : '?'}% warm=${mFinalShot.stats ? (mFinalShot.stats.regions.mobileGreeting.warmFrac * 100).toFixed(2) : '?'}%`);
  regionCheck(section, 'mobile-intro-greeting-band', '移动端 intro finale 祝福语带（mobileGreeting）暖金粒子存在（区域含少量光池金边；可读性/尺寸以目检为准）', mFinalShot.stats?.regions?.mobileGreeting, { minBright: 0.2, minWarm: 0.004, severity: 'P2', regionName: 'mobileGreeting' });
  const mFinalTreeBox = warmBandStats(mFinalShot.img, { x0: 60, y0: 120, x1: 330, y1: 665 });
  const mFinalGreetBox = warmBandStats(mFinalShot.img, { x0: 70, y0: 655, x1: 320, y1: 800 });
  observe(`移动端 intro finale 测量（近似）：cameraDistance=${fmt(mFinal?.cameraDistance)}；树区暖金包围盒≈${JSON.stringify(mFinalTreeBox)}（含装饰/光池上缘）；祝福语带暖金包围盒≈${JSON.stringify(mFinalGreetBox)}（含少量光池金边，仅记录）；greet=${fmt(mFinal?.greetingProgress)}，hint=${JSON.stringify(mUi?.hint?.rect)}，corner=${JSON.stringify(mUi?.corner?.rect)}`);
  recordClean(section, 'intro-mobile-clean', '移动端开场/跳过过程无 console.error / pageerror / 404 / 网络失败', mobileMark);

  // 还原桌面视口（供后续段）
  await setViewport({ width: 1440, height: 900, mobile: false, touch: false });
  await setReducedMotion('no-preference');
  states.introEnd = await state();
  recordClean(section, 'intro-final-clean', 'intro 全流程无 console.error / pageerror / 404 / 网络失败', sectionMark);
  observe(`intro 段结束：${snap(states.introEnd)}；总耗时 ${((Date.now() - sectionStart) / 1000).toFixed(1)}s；关键帧 ${coverage.length} 张 + 9 张额外目检帧`);
}

/* ═════════════════════════════════════════════════════════════════════════
 * 段：desktop（1440×900，基线 = ?quality=high&adaptive=0&intro=0 直达 finale）
 *   新默认：面板收起、树右移、标题+祝福语可见、launcher/replay/hint 可见；先真实点击 launcher 再操作面板。
 * ═════════════════════════════════════════════════════════════════════════ */
async function runDesktop() {
  const section = 'desktop';
  const sectionStart = Date.now();
  const desktopActLog = [];
  await setViewport({ width: 1440, height: 900, mobile: false, touch: false });
  await setReducedMotion('no-preference');
  const url = pageUrl({ quality: 'high', adaptive: '0', intro: '0' });
  report.parameters.desktop = { url, width: 1440, height: 900, deviceScaleFactor: 1, quality: 'high', adaptive: '0', intro: '0', note: 'intro=0 直达 finale；面板默认收起，先点 launcher' };
  const sectionMark = mark();
  const nav = await navigate(url, 'desktop-load', { sampleLoader: true, loaderShotName: 'desktop-loader.png' });
  if (nav.loader) observe(`桌面加载中捕获到 #loader（${nav.loader.width}×${nav.loader.height}）：${nav.loader.text}`);
  else observe('桌面加载轮询窗口内未捕获到可见的 #loader（加载过快或未显示）');
  record(section, 'desktop-loader-shot', '已捕获加载遮罩截图 qa/desktop-loader.png（可选）',
    Boolean(nav.loaderShot?.img), nav.loaderShot?.img ? `${nav.loaderShot.img.width}×${nav.loaderShot.img.height}，${(nav.loaderShot.buffer.length / 1024).toFixed(0)} KB` : '未在 loader 可见窗口内截到（不影响主验收）', { severity: 'P2' });

  const ready = await waitReady();
  if (!ready) {
    const debug = await pageDebug();
    record(section, 'desktop-ready', '应用就绪（?intro=0 直达 finale：ready / loader 隐藏 / canvas 可见）', false, `超时 ${READY_TIMEOUT}ms；${JSON.stringify(debug).slice(0, 1000)}`, { severity: 'P0' });
    recordClean(section, 'desktop-load-clean', '加载阶段无 console.error / pageerror / 404 / 网络失败', nav.mark);
    await safeCapture('desktop-failed.png', section);
    return;
  }
  record(section, 'desktop-ready', '应用就绪（?intro=0 直达 finale：ready / loader 隐藏 / canvas 可见）', true, `${((Date.now() - sectionStart) / 1000).toFixed(1)}s`);
  await sleep(STABLE_MS);

  /* 加载阶段检查 */
  const loaderInfo = await evaluate(LOADER_EXPR).catch(() => null);
  record(section, 'desktop-loader-hidden', '#loader 自动消失（ready 后不可见）', Boolean(loaderInfo && !loaderInfo.visible),
    loaderInfo ? (loaderInfo.present ? JSON.stringify({ display: loaderInfo.display, visibility: loaderInfo.visibility, opacity: loaderInfo.opacity }) : '#loader 已从 DOM 移除') : '无法读取 #loader');
  if (nav.loader) {
    record(section, 'desktop-loader-title', '加载遮罩含中文标题「星光粒子圣诞树」', nav.loader.text.includes('星光粒子圣诞树'), nav.loader.text, { severity: 'P2' });
  } else {
    observe('未能捕获 loader 可见态，标题/进度条文案由静态检查与目检覆盖');
  }
  let titleInfo = null;
  try { titleInfo = await evaluate(TITLE_EXPR); } catch { /* ignore */ }
  let h1Info = await evaluate(H1_EXPR).catch(() => null);
  if (!h1Info?.visible) {
    const shown = await waitFor(H1_VISIBLE_EXPR, 6000, 150);
    h1Info = await evaluate(H1_EXPR).catch(() => null);
    observe(shown ? `h1 在 ready+STABLE(${STABLE_MS}ms) 时尚未完全显示，等待 reveal 动画后可见` : 'h1 在 ready+STABLE 后 6s 内仍不可见');
  }
  let ui0 = await getIntroUi();
  if (!ui0?.title?.visible) { await sleep(600); ui0 = await getIntroUi(); }
  const h1InView = Boolean(h1Info && !h1Info.missing && h1Info.rect.x >= -1 && h1Info.rect.y >= -1 && h1Info.rect.x + h1Info.rect.w <= 1440 + 1 && h1Info.rect.y + h1Info.rect.h <= 900 + 1);
  record(section, 'desktop-title', '文档标题与 h1 含「星光粒子圣诞树」且 .title/h1 可见、位于视口内',
    Boolean(titleInfo?.title?.includes('星光粒子圣诞树') && titleInfo?.h1?.includes('星光粒子圣诞树') && h1Info?.visible && h1InView && ui0?.title?.visible),
    JSON.stringify({ title: titleInfo?.title, h1: titleInfo?.h1, h1Visible: h1Info?.visible, titleContainerVisible: ui0?.title?.visible, h1Size: h1Info?.fontSize, h1Rect: h1Info?.rect, h1InView }));
  recordClean(section, 'desktop-load-clean', '加载阶段无 console.error / pageerror / 404 / 网络失败', nav.mark);

  /* canvas / 状态 / intro=0 finale */
  await canvasCheck(section, 'desktop');
  const s0 = await state();
  states.desktopInitial = s0;
  const requiredFields = [
    'ready', 'theme', 'autoRotate', 'rotateSpeed', 'twinkle', 'bloom', 'density', 'snow', 'tier', 'particleCount', 'treeRotation', 'cameraDistance', 'fps',
    'introElapsed', 'introComplete', 'introPlaying', 'introMode', 'introSkipped', 'layoutProgress', 'treeOffsetX', 'greetingProgress',
  ];
  const missingFields = requiredFields.filter((field) => !s0 || s0[field] === undefined);
  record(section, 'desktop-state-fields', 'getState() 暴露契约字段（含 intro 新字段）', missingFields.length === 0,
    missingFields.length ? `缺失：${missingFields.join(', ')}；state=${JSON.stringify(s0)}` : snap(s0));
  record(section, 'desktop-state-basic', '初始状态：ready / density=1 / tier=high / particleCount>1000',
    Boolean(s0 && s0.ready === true && Math.abs(Number(s0.density) - 1) < 0.001 && s0.tier === 'high' && Number(s0.particleCount) > 1000), snap(s0));
  record(section, 'desktop-state-theme', '初始主题为默认 golden', Boolean(s0 && s0.theme === 'golden'), snap(s0));
  record(section, 'desktop-state-autorotate-default', '默认开启自动旋转（未启用 reduced-motion）', Boolean(s0 && s0.autoRotate === true), snap(s0), { severity: 'P2' });
  record(section, 'desktop-intro0', '?intro=0 直达 finale：introComplete / introMode=finale / 跳过标记 / 树右移 4.9 / 祝福语 1 / 标题可见 / 面板收起',
    Boolean(s0 && s0.introComplete === true && introModeOf(s0) === 'finale' && s0.introPlaying === false && s0.introSkipped === true && Number(s0.layoutProgress) >= 0.999 && Math.abs(Number(s0.treeOffsetX) - 4.9) <= 0.4 && Number(s0.greetingProgress) >= 0.999 && ui0?.title?.visible),
    `${snap(s0)}；treeOffsetX=${fmt(s0?.treeOffsetX)}；greetingProgress=${fmt(s0?.greetingProgress)}；ui: ${uiSummary(ui0)}`);
  const ps0 = await panelState();
  record(section, 'desktop-panel-default', 'finale 默认面板收起、launcher 可见（不自动弹面板）',
    Boolean(ps0.collapsed && ps0.launcherVisible), `panel visible=${ps0.visible}, ratio=${ps0.ratio}, open=${ps0.open}, collapsed=${ps0.collapsed}, launcherVisible=${ps0.launcherVisible}`);
  const finaleOverlaps = overlapProblems(ui0, [['title', 'replay'], ['title', 'launcher'], ['replay', 'launcher'], ['title', 'hint'], ['title', 'corner'], ['hint', 'corner']]);
  const finaleWithin = ['title', 'h1', 'replay', 'launcher', 'hint', 'corner'].every((key) => !ui0?.[key]?.visible || inViewport(ui0[key].rect, 1440, 900, 3));
  const finaleOverflow = Boolean(ui0?.scroll && ui0.scroll.htmlW <= 1441 && ui0.scroll.htmlH <= 901 && ui0.scroll.bodyW <= 1441 && ui0.scroll.bodyH <= 901);
  record(section, 'desktop-finale-ui', 'finale UI（1440×900）：标题/launcher/replay/hint/corner 可见、skip 隐藏、无重叠、无溢出、均在视口内',
    Boolean(ui0?.title?.visible && ui0?.replay?.visible && ui0?.launcher?.visible && ui0?.hint?.visible && ui0?.corner?.visible && !ui0?.skip?.visible && finaleOverlaps.length === 0 && finaleWithin && finaleOverflow),
    `${uiSummary(ui0)}；overlaps=${finaleOverlaps.join(',') || '无'}；within=${finaleWithin}；overflowOk=${finaleOverflow}`);

  /* 默认数值文本（面板收起时 DOM 文本仍可读；UI 在 attach 时已初始化） */
  const texts0 = await readTexts();
  if (texts0 && s0) {
    const expectedSpeed = Math.round(Number(s0.rotateSpeed) * 100);
    const expectedTwinkle = Math.round(Number(s0.twinkle) * 100);
    const expectedBloom = Math.round(Number(s0.bloom) * 100);
    const okTexts = pct(100).test(texts0.density || '') && hasDigits(texts0.count)
      && pct(expectedSpeed).test(texts0.speed || '') && pct(expectedTwinkle).test(texts0.twinkle || '') && pct(expectedBloom).test(texts0.bloom || '');
    record(section, 'desktop-slider-default-text', '默认滑杆数值文本与状态一致（密度 100%，速度/闪烁/辉光对应 %）', okTexts,
      JSON.stringify({ texts: texts0, expectedSpeed, expectedTwinkle, expectedBloom }), { severity: 'P2' });
  }

  /* hero：默认自动旋转开启 + finale 构图 + 面板收起（README 用图） */
  await sleep(1400);
  const heroShot = await capture('desktop-hero.png', { section, expected: { width: 1440, height: 900 }, meta: { captureMethod: 'Page.captureScreenshot(hero: finale, autoRotate on, panel closed)' } });
  nonBlackCheck(section, 'desktop-hero-non-black', 'desktop-hero 画面非全黑', heroShot.stats);
  treeBodyCheck(section, 'desktop-hero-tree', 'desktop-hero 树体已渲染且位于右侧（树冠区域暖金/亮部）', heroShot.stats, { expectWarm: true });
  regionCheck(section, 'desktop-hero-greeting', 'desktop-hero 左侧出现粒子祝福语（introGreeting 区域亮部/暖金启发式）', heroShot.stats?.regions?.introGreeting, { minBright: 0.015, minWarm: 0.006, severity: 'P1', regionName: 'introGreeting' });

  /* 先真实点击 launcher 打开面板 */
  const open0 = await act('#panel-launcher', async () => (await panelState()).open, { timeout: 8000 });
  desktopActLog.push({ control: 'panel-launcher(initial-open)', method: open0.method });
  await sleep(500);
  const psOpen0 = await panelState();
  record(section, 'desktop-panel-open-initial', '真实点击 #panel-launcher 打开面板（finale → 面板展开）',
    Boolean(open0.ok && psOpen0.open), `method=${open0.method}, hit=${open0.click?.hit || 'n/a'}, hitSelf=${open0.click?.hitSelf}, panel open=${psOpen0.open}, ratio=${psOpen0.ratio}, rect=${JSON.stringify(psOpen0.rect)}`);
  const idsInfo = await evaluate(`(() => {
    const ids = ${JSON.stringify(REQUIRED_DOM_IDS)};
    return { missing: ids.filter((id) => id !== 'loader' && !document.getElementById(id)), loaderPresent: !!document.getElementById('loader'), count: ids.length };
  })()`).catch(() => null);
  record(section, 'desktop-stable-ids', '契约稳定 DOM ID 均存在于运行时 DOM（含 skip-intro / replay-intro）',
    Boolean(idsInfo && idsInfo.missing.length === 0),
    idsInfo ? (idsInfo.missing.length ? `缺失：${idsInfo.missing.join(', ')}` : `${idsInfo.count} 个 ID，loader ${idsInfo.loaderPresent ? '仍在 DOM' : '已移除（加载时存在）'}`) : '无法读取 DOM');

  /* 自动旋转 */
  const controlMark = mark();
  if (!(s0 && s0.autoRotate === true)) {
    const enable = await act('#auto-rotate', async () => (await state())?.autoRotate === true, { timeout: 5000 });
    desktopActLog.push({ control: 'auto-rotate-enable', method: enable.method });
    observe(`默认未开启自动旋转，已通过界面开启（${enable.method}，ok=${enable.ok}）`);
  }
  await sleep(500);
  const onSample = await rotationSample(4500, 5);
  record(section, 'desktop-autorotate-on', '自动旋转开启时 treeRotation 持续变化', Boolean(onSample && onSample.delta > 0.04),
    onSample ? `Δ=${onSample.delta.toFixed(3)} rad / ${onSample.dt.toFixed(2)}s（${onSample.rate.toFixed(3)} rad/s），fps样本=${onSample.readings.map((r) => fmt(r.fps)).join('/')}` : '采样失败');
  const offAct = await act('#auto-rotate', async () => { const st = await state(); return Boolean(st && st.autoRotate === false); }, { timeout: 5000 });
  desktopActLog.push({ control: 'auto-rotate-off', method: offAct.method });
  await sleep(700);
  const offChecked = await evaluate(`document.querySelector('#auto-rotate') ? document.querySelector('#auto-rotate').checked : null`).catch(() => null);
  const offSample = await rotationSample(3000, 3);
  const offState = await state();
  record(section, 'desktop-autorotate-off', '真实点击关闭自动旋转后 treeRotation 停止（|Δ| < 0.02 rad）',
    Boolean(offAct.ok && offChecked === false && offSample && Math.abs(offSample.delta) < 0.02),
    `click=${offAct.method}，state.autoRotate=${offState?.autoRotate}，#auto-rotate.checked=${offChecked}，Δ=${offSample ? offSample.delta.toFixed(4) : 'n/a'} rad / ${offSample?.dt?.toFixed(2)}s`);
  const onAct = await act('#auto-rotate', async () => (await state())?.autoRotate === true, { timeout: 5000 });
  desktopActLog.push({ control: 'auto-rotate-on', method: onAct.method });
  await sleep(550);
  record(section, 'desktop-autorotate-toggle', '自动旋转开关可再次开启', Boolean(onAct.ok && (await state())?.autoRotate === true), `method=${onAct.method}`, { severity: 'P2' });

  /* 速度 */
  await setSlider('rotate-speed', 0);
  await sleep(800);
  const sZero = await waitState((st) => Math.abs(Number(st.rotateSpeed)) < 0.02, 4000);
  const txtZero = await readText('rotate-speed-value');
  const zeroSample = await rotationSample(2600, 3);
  record(section, 'desktop-speed-zero', '速度 0：state.rotateSpeed≈0、文本 0%、树停止旋转',
    Boolean(sZero && pct(0).test(txtZero || '') && zeroSample && Math.abs(zeroSample.delta) < 0.03),
    `rotateSpeed=${sZero?.rotateSpeed}, text="${txtZero}", Δ=${zeroSample ? zeroSample.delta.toFixed(4) : 'n/a'} rad / ${zeroSample?.dt?.toFixed(2)}s`);
  await setSlider('rotate-speed', 100);
  await sleep(500);
  const sHigh = await waitState((st) => Number(st.rotateSpeed) > 0.98, 5000);
  const txtHigh = await readText('rotate-speed-value');
  const highSample = await rotationSample(4000, 5);
  const onRate = onSample?.rate ?? 0;
  const highRate = highSample?.rate ?? 0;
  record(section, 'desktop-speed-high', '速度 100：state.rotateSpeed≈1、文本 100%、转速明显高于默认',
    Boolean(sHigh && pct(100).test(txtHigh || '') && highSample && highSample.delta > 0.12 && highRate > onRate * 1.4),
    `rotateSpeed=${sHigh?.rotateSpeed}, text="${txtHigh}", rate=${highRate.toFixed(3)} rad/s vs 默认 ${onRate.toFixed(3)} rad/s（Δ=${highSample?.delta?.toFixed(3)} rad）`);
  await setSlider('rotate-speed', 32);
  await sleep(350);
  const sRestoredSpeed = await waitState((st) => Math.abs(Number(st.rotateSpeed) - 0.32) < 0.02, 4000);
  observe(`rotate-speed 恢复 32：state.rotateSpeed=${sRestoredSpeed?.rotateSpeed}, text="${await readText('rotate-speed-value')}"`);
  const offForShots = await act('#auto-rotate', async () => { const st = await state(); return Boolean(st && st.autoRotate === false); }, { timeout: 8000 });
  desktopActLog.push({ control: 'auto-rotate-off(shots)', method: offForShots.method });
  await sleep(800);
  if (!offForShots.ok) observe(`截屏前关闭自动旋转未确认成功（method=${offForShots.method}）`);

  /* 闪烁 / 辉光 */
  await setSlider('twinkle', 0); await sleep(450);
  const sTw0 = await waitState((st) => Math.abs(Number(st.twinkle)) < 0.02, 4000);
  const tTw0 = await readText('twinkle-value');
  await setSlider('twinkle', 100); await sleep(450);
  const sTw1 = await waitState((st) => Number(st.twinkle) > 0.98, 4000);
  const tTw1 = await readText('twinkle-value');
  record(section, 'desktop-twinkle', '闪烁 0/100：state.twinkle 与文本回读正确',
    Boolean(sTw0 && sTw1 && pct(0).test(tTw0 || '') && pct(100).test(tTw1 || '')),
    `0 → state=${sTw0?.twinkle}, text="${tTw0}"；100 → state=${sTw1?.twinkle}, text="${tTw1}"`);
  await setSlider('twinkle', 65);
  await waitState((st) => Math.abs(Number(st.twinkle) - 0.65) < 0.02, 4000);

  await setSlider('bloom', 0); await sleep(800);
  const sBl0 = await waitState((st) => Math.abs(Number(st.bloom)) < 0.02, 4000);
  const tBl0 = await readText('bloom-value');
  await sleep(500);
  const imgBloom0 = await grab().catch(() => null);
  await setSlider('bloom', 100); await sleep(800);
  const sBl1 = await waitState((st) => Number(st.bloom) > 0.98, 4000);
  const tBl1 = await readText('bloom-value');
  await sleep(500);
  const imgBloom1 = await grab().catch(() => null);
  record(section, 'desktop-bloom', '辉光 0/100：state.bloom 与文本回读正确',
    Boolean(sBl0 && sBl1 && pct(0).test(tBl0 || '') && pct(100).test(tBl1 || '')),
    `0 → state=${sBl0?.bloom}, text="${tBl0}"；100 → state=${sBl1?.bloom}, text="${tBl1}"`);
  if (imgBloom0?.stats && imgBloom1?.stats) {
    const brighter = imgBloom1.stats.meanLuma >= imgBloom0.stats.meanLuma * 1.01
      || imgBloom1.stats.veryBrightFrac >= imgBloom0.stats.veryBrightFrac * 1.1;
    record(section, 'desktop-bloom-visual', '辉光 0→100 画面亮度/高光有可见提升', brighter,
      `meanLuma ${imgBloom0.stats.meanLuma} → ${imgBloom1.stats.meanLuma}；veryBright ${(imgBloom0.stats.veryBrightFrac * 100).toFixed(3)}% → ${(imgBloom1.stats.veryBrightFrac * 100).toFixed(3)}%`, { severity: 'P2' });
  }
  await setSlider('bloom', 50);
  await waitState((st) => Math.abs(Number(st.bloom) - 0.5) < 0.02, 4000);
  recordClean(section, 'desktop-controls-clean', '旋转/速度/闪烁/辉光操作无 console.error / pageerror / 网络失败', controlMark);

  /* 面板开合辅助（真实鼠标；所有主题/密度/面板截图都在 finale 构图 + 面板收起下拍） */
  async function closePanelForShot(label) {
    const c = await act('#panel-close', async () => (await panelState()).collapsed, { timeout: 8000 });
    desktopActLog.push({ control: `panel-close(${label})`, method: c.method });
    await sleep(1050);
    const ps = await panelState();
    if (c.method === 'js-fallback') observe(`关闭面板(${label})真实点击未生效，JS 兜底；hit=${c.click?.hit || 'n/a'}`);
    return { ok: c.ok && ps.collapsed, ps, click: c.click, method: c.method };
  }
  async function openPanelForControls(label) {
    const o = await act('#panel-launcher', async () => (await panelState()).open, { timeout: 8000 });
    desktopActLog.push({ control: `panel-launcher(${label})`, method: o.method });
    await sleep(700);
    const ps = await panelState();
    if (o.method === 'js-fallback') observe(`展开面板(${label})真实点击未生效，JS 兜底；hit=${o.click?.hit || 'n/a'}`);
    return { ok: o.ok && ps.open, ps, click: o.click, method: o.method };
  }

  /* 主题：每套主题都真实点按钮 → 等色彩插值 → 关面板 → 截 finale 图 → 再开面板 */
  await sleep(900);
  const themeMark = mark();
  const tinfo = await themeState();
  const buttons = tinfo?.buttons || [];
  const mappedThemes = buttons.map((b) => b.theme || THEME_ORDER[b.index]);
  const allThemes = THEME_ORDER.every((id) => mappedThemes.includes(id));
  const pressedAttrs = buttons.length > 0 && buttons.every((b) => b.pressed === 'true' || b.pressed === 'false');
  record(section, 'desktop-theme-buttons', '主题按钮 4 个、可映射 golden/ice/classic/aurora、带 aria-pressed',
    Boolean(tinfo?.exists && buttons.length === 4 && allThemes && pressedAttrs),
    JSON.stringify(buttons.map((b) => ({ theme: b.theme, pressed: b.pressed, text: b.text, size: `${b.w}×${b.h}` }))));
  if (buttons.some((b) => Math.min(b.w, b.h) < 40)) {
    record(section, 'desktop-theme-touch-size', '主题按钮触控目标 ≥ 40px', false,
      `尺寸：${buttons.map((b) => `${b.theme || b.index}=${b.w}×${b.h}`).join(', ')}`, { severity: 'P2' });
  }
  const themeAccents = {};
  for (const id of THEME_ORDER) {
    const selected = await selectTheme(id);
    desktopActLog.push({ control: `theme-${id}`, method: selected.method });
    await sleep(1600);
    if (id === 'golden') {
      // 第一套：当前面板已开（controls 之后），选完 golden 后关面板再截图
    }
    const closed = await closePanelForShot(`theme-${id}`);
    if (!closed.ok) observe(`主题 ${id} 截图前关面板未成功：${JSON.stringify(closed.ps)}`);
    const shot = await capture(THEME_SHOT[id], { section, expected: { width: 1440, height: 900 } });
    const st = await state();
    states[`desktopTheme_${id}`] = st;
    const ti = await themeState();
    const index = themeButtonIndex(ti, id);
    const button = ti?.buttons?.[index];
    const others = (ti?.buttons || []).filter((_, i) => i !== index);
    const pressedOk = Boolean(button && button.pressed === 'true' && others.length === 3 && others.every((b) => b.pressed === 'false'));
    record(section, `desktop-theme-${id}`, `主题 ${id}：真实点击后 state.theme / aria-pressed 正确；finale 截图为面板收起构图`,
      Boolean(selected.ok && st && st.theme === id && pressedOk && closed.ok),
      `click=${selected.method}, state.theme=${st?.theme}, 选中 pressed=${button?.pressed}, 其它=${others.map((b) => b.pressed).join('/')}, 面板收起=${closed.ps.collapsed}, 按钮 data-theme=${(ti?.buttons || []).map((b) => b.theme).join(',')}`);
    if (id === 'golden') {
      nonBlackCheck(section, 'desktop-golden-non-black', '桌面 golden 画面非全黑', shot.stats);
      treeBodyCheck(section, 'desktop-golden-tree', '桌面 golden 树体已渲染且位于右侧（树冠区域暖金/亮部启发式，配合目检）', shot.stats, { expectWarm: true });
      regionCheck(section, 'desktop-golden-greeting', '桌面 golden 左侧出现粒子祝福语（introGreeting 区域启发式）', shot.stats?.regions?.introGreeting, { minBright: 0.015, minWarm: 0.006, severity: 'P1', regionName: 'introGreeting' });
      observe(`golden 曝光指标：meanLuma=${shot.stats?.meanLuma}, 极亮=${(shot.stats?.veryBrightFrac * 100).toFixed(2)}%, p99=${shot.stats?.p99}, 暖金=${(shot.stats?.warmFrac * 100).toFixed(2)}%, 整帧暖金=${(shot.stats?.warmFrac * 100).toFixed(2)}%`);
    } else {
      const goldenImg = savedImages.get('desktop-golden.png');
      const diff = imageDiff(goldenImg, shot.img);
      record(section, `desktop-theme-${id}-visual`, `主题 ${id} 与 golden 截图有可见差异`,
        Boolean(diff && diff.meanAbsDiff >= 0.8 && diff.changedFrac >= 0.008),
        diff ? `meanAbsDiff=${diff.meanAbsDiff}, changedFrac=${(diff.changedFrac * 100).toFixed(2)}%, meanLuma ${diff.meanLumaA}→${diff.meanLumaB}` : '无法比较（golden 缺失/尺寸不同）');
      nonBlackCheck(section, `desktop-${id}-non-black`, `桌面 ${id} 画面非全黑`, shot.stats);
      treeBodyCheck(section, `desktop-${id}-tree`, `桌面 ${id} 树体已渲染且位于右侧（树冠区域亮部启发式）`, shot.stats, { expectWarm: false });
    }
    themeAccents[id] = ti?.accent || '';
    if (!selected.ok) observe(`主题 ${id} 点击失败：${selected.reason || '未知'}；截图可能仍是上一主题`);
    if (ti && (ti.htmlTheme || ti.bodyTheme || ti.panelTheme)) {
      observe(`主题 ${id} 页面 data-theme：html=${ti.htmlTheme}, body=${ti.bodyTheme}, panel=${ti.panelTheme}`);
    }
    if (id !== THEME_ORDER[THEME_ORDER.length - 1]) {
      const opened = await openPanelForControls(`theme-${id}-next`);
      if (!opened.ok) observe(`主题 ${id} 后重新打开面板未成功`);
    }
  }
  const goldenAccent = themeAccents.golden;
  const iceAccent = themeAccents.ice;
  if (goldenAccent || iceAccent) {
    record(section, 'desktop-theme-css-var', '主题切换同步 CSS 变量（--accent 变化）',
      Boolean(goldenAccent && iceAccent && goldenAccent !== iceAccent), `golden="${goldenAccent}", ice="${iceAccent}"`, { severity: 'P2' });
  }
  recordClean(section, 'desktop-theme-clean', '主题切换与截图过程无 console.error / pageerror / 网络失败', themeMark);
  // 此时面板应在 aurora 截图后重新打开（若无可再打开）
  let psAfterThemes = await panelState();
  if (!psAfterThemes.open) await openPanelForControls('after-themes');
  const backToGolden = await selectTheme('golden');
  desktopActLog.push({ control: 'theme-golden(restore)', method: backToGolden.method });
  await sleep(1600);
  if (!backToGolden.ok) observe('主题未能切回 golden（后续密度截图为当前主题）');

  /* 密度 40% / 140% / 恢复 100%：设置后关面板→截图→（面板收起时）继续设置下一档 */
  const densityMark = mark();
  const baseState = await state();
  const baseCount = Number(baseState?.particleCount);
  const baseTexts = await readTexts();
  await setSlider('density', 40);
  const s40 = await waitState((st) => Math.abs(Number(st.density) - 0.4) < 0.011 && Number(st.particleCount) > 0 && Number(st.particleCount) < baseCount * 0.72, 25000);
  await sleep(800);
  const t40 = await readTexts();
  const closed40 = await closePanelForShot('density-40');
  const shot40 = await capture('desktop-density-40.png', { section, expected: { width: 1440, height: 900 } });
  await canvasCheck(section, 'density40');
  record(section, 'desktop-density-40', '密度 40%：state.density≈0.4、particleCount 降至约 40%、文本 40%',
    Boolean(s40 && pct(40).test(t40?.density || '') && hasDigits(t40?.count) && t40?.count !== baseTexts?.count && closed40.ok),
    `density=${s40?.density}, particleCount=${s40?.particleCount} (base ${baseCount}, ratio ${(Number(s40?.particleCount) / baseCount).toFixed(3)}), text="${t40?.density}", count="${t40?.count}"`);
  nonBlackCheck(section, 'desktop-density-40-non-black', '密度 40% 画面非全黑', shot40.stats);
  treeBodyCheck(section, 'desktop-density-40-tree', '密度 40% 树体仍可见（树冠区域暖金/亮部）', shot40.stats, { expectWarm: true });
  await setSlider('density', 140);
  const s140 = await waitState((st) => Math.abs(Number(st.density) - 1.4) < 0.011 && Number(st.particleCount) > baseCount * 1.2, 25000);
  await sleep(800);
  const t140 = await readTexts();
  const shot140 = await capture('desktop-density-140.png', { section, expected: { width: 1440, height: 900 } });
  record(section, 'desktop-density-140', '密度 140%：state.density≈1.4、particleCount 升至约 140%、文本 140%',
    Boolean(s140 && pct(140).test(t140?.density || '') && hasDigits(t140?.count) && t140?.count !== t40?.count),
    `density=${s140?.density}, particleCount=${s140?.particleCount} (base ${baseCount}, ratio ${(Number(s140?.particleCount) / baseCount).toFixed(3)}), text="${t140?.density}", count="${t140?.count}"`);
  nonBlackCheck(section, 'desktop-density-140-non-black', '密度 140% 画面非全黑', shot140.stats);
  treeBodyCheck(section, 'desktop-density-140-tree', '密度 140% 树体仍可见（树冠区域暖金/亮部）', shot140.stats, { expectWarm: true });
  await setSlider('density', 100);
  const s100back = await waitState((st) => Math.abs(Number(st.density) - 1) < 0.011 && Math.abs(Number(st.particleCount) - baseCount) <= Math.max(1, baseCount * 0.05), 25000);
  await sleep(800);
  const t100 = await readTexts();
  const densityEndState = await state();
  record(section, 'desktop-density-restore', '密度可恢复 100%：state.density=1、particleCount 回到基准附近、文本 100%',
    Boolean(s100back && pct(100).test(t100?.density || '') && densityEndState && densityEndState.ready === true),
    `density=${s100back?.density}, particleCount=${s100back?.particleCount} (base ${baseCount}), text="${t100?.density}", count="${t100?.count}", autoRotate=${densityEndState?.autoRotate}, theme=${densityEndState?.theme}`);
  await canvasCheck(section, 'densityEnd');
  recordClean(section, 'desktop-density-clean', '密度重建过程无 console.error / pageerror / 网络失败', densityMark);

  /* 重新打开面板，继续雪/复位/面板开合/键盘 */
  const reopenForControls = await openPanelForControls('after-density');
  if (!reopenForControls.ok) observe('密度之后重新打开面板未成功');

  /* 飘雪 */
  const snowMark = mark();
  const snowBefore = await state();
  const snowOff = await act('#snow', async () => { const st = await state(); return Boolean(st && st.snow === false); }, { timeout: 5000 });
  desktopActLog.push({ control: 'snow-off', method: snowOff.method });
  const snowCheckedOff = await evaluate(`document.querySelector('#snow') ? document.querySelector('#snow').checked : null`).catch(() => null);
  const snowOn = await act('#snow', async () => { const st = await state(); return Boolean(st && st.snow === true); }, { timeout: 5000 });
  desktopActLog.push({ control: 'snow-on', method: snowOn.method });
  const snowEnd = await state();
  record(section, 'desktop-snow', '飘雪开关：真实点击可关闭/开启，state.snow 与复选框一致',
    Boolean(snowOff.ok && snowOn.ok && snowEnd?.snow === true && snowCheckedOff === false),
    `默认=${snowBefore?.snow}, off=${snowOff.method}(ok=${snowOff.ok}), checked=${snowCheckedOff}, on=${snowOn.method}(ok=${snowOn.ok}), state=${snowEnd?.snow}`);
  recordClean(section, 'desktop-snow-clean', '飘雪开关操作无错误', snowMark);

  /* 复位视角（finale 树在右侧：拖拽/滚轮在树右侧自由区域，避开面板与标题） */
  const resetMark = mark();
  await sleep(400);
  const initialDist = Number(s0?.cameraDistance);
  const W = viewport.width; const H = viewport.height;
  const dragX = Math.round(W * 0.66); const dragY = Math.round(H * 0.56);
  await dragAt(dragX, dragY, 150, 22);
  await sleep(900);
  const afterDrag = await state();
  observe(`拖拽后 state：cameraDistance=${fmt(afterDrag?.cameraDistance)}, treeRotation=${fmt(afterDrag?.treeRotation)}（state 未暴露相机方位角；拖拽通过真实指针事件派发）`);
  await wheelAt(Math.round(W * 0.66), Math.round(H * 0.6), 240, 3);
  await sleep(1100);
  let afterZoom = await state();
  if (afterZoom && initialDist && Math.abs(Number(afterZoom.cameraDistance) - initialDist) < initialDist * 0.01) {
    await wheelAt(Math.round(W * 0.66), Math.round(H * 0.6), 600, 4);
    await sleep(1100);
    afterZoom = await state();
  }
  const zoomChanged = Boolean(afterZoom && initialDist && Math.abs(Number(afterZoom.cameraDistance) - initialDist) > initialDist * 0.015);
  record(section, 'desktop-zoom-wheel', '鼠标滚轮可缩放视角（cameraDistance 发生变化）', zoomChanged,
    `initial=${fmt(initialDist)} → afterZoom=${fmt(afterZoom?.cameraDistance)}（Δ=${fmt(Number(afterZoom?.cameraDistance) - initialDist)}）`);
  const resetVerify = async (timeout = 25000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const st = await state();
      if (st && initialDist && Math.abs(Number(st.cameraDistance) - initialDist) <= Math.max(0.05, initialDist * 0.02)) return st;
      await sleep(320);
    }
    return null;
  };
  const resetAct = await act('#reset-view', async () => Boolean(await resetVerify(25000)), { timeout: 25000 });
  desktopActLog.push({ control: 'reset-view', method: resetAct.method });
  if (resetAct.method === 'js-fallback') observe(`复位视角真实鼠标点击未命中/未生效，使用 JS 兜底成功；click.hit=${resetAct.click?.hit || 'n/a'}, hitSelf=${resetAct.click?.hitSelf}`);
  await sleep(600);
  const afterReset = await state();
  const resetOk = Boolean(afterReset && initialDist && Math.abs(Number(afterReset.cameraDistance) - initialDist) <= Math.max(0.05, initialDist * 0.02));
  record(section, 'desktop-reset-view', '点击复位视角后 cameraDistance 回到初始值（±2%）',
    Boolean(zoomChanged && resetAct.ok && resetOk),
    `initial=${fmt(initialDist)}, zoomed=${fmt(afterZoom?.cameraDistance)}, reset=${fmt(afterReset?.cameraDistance)}；按钮 method=${resetAct.method}, click.hit=${resetAct.click?.hit || 'n/a'}, hitSelf=${resetAct.click?.hitSelf}${zoomChanged ? '' : '（滚轮未改变距离，复位无法验证）'}`);
  recordClean(section, 'desktop-reset-clean', '拖拽/滚轮/复位过程无 console.error / pageerror / 网络失败', resetMark);

  /* 面板收起/展开 + finale 面板收起/打开证据 */
  await sleep(400);
  const panelMark = mark();
  const closeAct = await act('#panel-close', async () => (await panelState()).collapsed, { timeout: 8000 });
  desktopActLog.push({ control: 'panel-close', method: closeAct.method });
  if (closeAct.method === 'js-fallback') observe(`关闭面板真实点击未生效，JS 兜底；click.hit=${closeAct.click?.hit || 'n/a'}, hitSelf=${closeAct.click?.hitSelf}`);
  await sleep(800);
  let psClosed = await panelState();
  record(section, 'desktop-panel-collapse', '真实点击 #panel-close 收起面板，launcher 出现（finale）',
    Boolean(closeAct.ok && psClosed.collapsed && psClosed.launcherVisible),
    `method=${closeAct.method}, attempts=${JSON.stringify(closeAct.attempts)}, panel visible=${psClosed.visible}, ratio=${psClosed.ratio}, bodyClass=${psClosed.bodyClass}, launcherVisible=${psClosed.launcherVisible}, launcherRect=${JSON.stringify(psClosed.launcherRect)}`);
  const closedShot = await safeCapture('desktop-panel-closed.png', section);
  if (closedShot?.stats) nonBlackCheck(section, 'desktop-panel-closed-non-black', '面板收起后画面非全黑', closedShot.stats);
  if (closedShot?.stats) treeBodyCheck(section, 'desktop-panel-closed-tree', '面板收起后树体仍可见（树冠区域暖金/亮部）', closedShot.stats, { expectWarm: true });
  const openAct = await act('#panel-launcher', async () => (await panelState()).open, { timeout: 8000 });
  desktopActLog.push({ control: 'panel-launcher', method: openAct.method });
  if (openAct.method === 'js-fallback') observe(`展开面板真实点击未生效，JS 兜底；click.hit=${openAct.click?.hit || 'n/a'}, hitSelf=${openAct.click?.hitSelf}`);
  await sleep(800);
  const psOpen = await panelState();
  record(section, 'desktop-panel-expand', '真实点击 #panel-launcher 重新展开面板',
    Boolean(openAct.ok && psOpen.open), `method=${openAct.method}, click.hit=${openAct.click?.hit || 'n/a'}, hitSelf=${openAct.click?.hitSelf}, panel visible=${psOpen.visible}, ratio=${psOpen.ratio}, rect=${JSON.stringify(psOpen.rect)}`);
  const openShot = await safeCapture('desktop-panel-open.png', section);
  if (openShot?.stats) {
    nonBlackCheck(section, 'desktop-panel-open-non-black', '面板打开画面非全黑', openShot.stats);
    treeBodyCheck(section, 'desktop-panel-open-tree', '面板打开时树体左/中部仍可见（区域避开面板）', openShot.stats, { expectWarm: true });
    observe(`面板打开时树右缘可能被面板覆盖：见 qa/desktop-panel-open.png（目检；面板默认收起，用户主动打开）`);
  }
  recordClean(section, 'desktop-panel-clean', '面板收起/展开过程无错误', panelMark);

  /* 键盘 focus-visible（可选） */
  const focusSeen = [];
  for (let i = 0; i < 14; i += 1) {
    await pressKey('Tab', 'Tab', 9);
    await sleep(80);
    try {
      const focused = await evaluate(`(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el === document.documentElement) return null;
        const cs = getComputedStyle(el);
        let focusVisible = false;
        try { focusVisible = el.matches(':focus-visible'); } catch (e) { focusVisible = false; }
        return { tag: el.tagName, id: el.id || '', cls: String(el.className || '').slice(0, 40), focusVisible, outline: cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor, boxShadow: cs.boxShadow !== 'none' };
      })()`);
      if (focused) focusSeen.push(focused);
    } catch { /* ignore */ }
  }
  const styledFocus = focusSeen.filter((f) => f.focusVisible && ((f.outline && !/none|0px/.test(f.outline)) || f.boxShadow));
  record(section, 'desktop-focus-visible', '键盘 focus-visible 有可见焦点样式（可选）', styledFocus.length > 0,
    `Tab 聚焦 ${focusSeen.length} 次；可见焦点样式 ${styledFocus.length} 次${styledFocus[0] ? `；示例 ${styledFocus[0].id || styledFocus[0].tag}: outline=${styledFocus[0].outline}, boxShadow=${styledFocus[0].boxShadow}` : ''}`,
    { severity: 'P2' });

  /* 关闭面板后 resize（finale 构图干净） */
  const preResizeClose = await closePanelForShot('pre-resize');
  if (!preResizeClose.ok) observe('resize 前关面板未成功');

  /* resize 1440×900 → 1100×700 */
  const resizeMark = mark();
  await setViewport({ width: 1100, height: 700, mobile: false, touch: false });
  await sleep(1600);
  const resizeCanvas = await canvasCheck(section, 'resize');
  const resizeState = await state();
  const resizeUi = await getIntroUi();
  states.desktopResize = resizeState;
  record(section, 'desktop-resize-size', 'resize 至 1100×700：canvas 跟随、finale 状态保持（ready/introComplete/树右移/标题可见）',
    Boolean(resizeCanvas && Math.abs(resizeCanvas.css.w - 1100) <= 1.5 && Math.abs(resizeCanvas.css.h - 700) <= 1.5 && resizeState?.ready === true && resizeState?.introComplete === true && Math.abs(Number(resizeState?.treeOffsetX) - 4.9) <= 0.4 && resizeUi?.title?.visible),
    resizeCanvas ? `css=${resizeCanvas.css.w.toFixed(0)}×${resizeCanvas.css.h.toFixed(0)}, buffer=${resizeCanvas.buffer.w}×${resizeCanvas.buffer.h}, state.ready=${resizeState?.ready}, introComplete=${resizeState?.introComplete}, treeOffsetX=${fmt(resizeState?.treeOffsetX)}, title=${resizeUi?.title?.visible}` : 'canvas 读取失败');
  const resizeOverflow = await overflowInfo();
  record(section, 'desktop-resize-overflow', 'resize 后无页面滚动溢出', overflowProblems(resizeOverflow).length === 0, overflowProblems(resizeOverflow).join('；') || '无溢出');
  const resizeShot = await capture('resize-1100x700.png', { section, expected: { width: 1100, height: 700 } });
  nonBlackCheck(section, 'desktop-resize-non-black', 'resize 后画面仍正常渲染（非全黑）', resizeShot.stats);
  treeBodyCheck(section, 'desktop-resize-tree', 'resize 后树体仍可见（树冠区域暖金/亮部）', resizeShot.stats, { expectWarm: true });
  recordClean(section, 'desktop-resize-clean', 'resize 过程无 console.error / pageerror / 网络失败', resizeMark);
  await setViewport({ width: 1440, height: 900, mobile: false, touch: false });
  await sleep(1400);
  const restoredCanvas = await canvasCheck(section, 'restore');
  const restoredState = await state();
  record(section, 'desktop-resize-restore', 'resize 回 1440×900：canvas 恢复、state.ready 仍为 true',
    Boolean(restoredCanvas && Math.abs(restoredCanvas.css.w - 1440) <= 1.5 && Math.abs(restoredCanvas.css.h - 900) <= 1.5 && restoredState?.ready === true),
    restoredCanvas ? `css=${restoredCanvas.css.w.toFixed(0)}×${restoredCanvas.css.h.toFixed(0)}, buffer=${restoredCanvas.buffer.w}×${restoredCanvas.buffer.h}, state.ready=${restoredState?.ready}` : 'canvas 读取失败');
  recordClean(section, 'desktop-resize-restore-clean', 'resize 恢复过程无错误', resizeMark);

  /* 1920×1080 额外视口（finale：标题左、树右、面板收起） */
  const xlMark = mark();
  await setViewport({ width: 1920, height: 1080, mobile: false, touch: false });
  await sleep(1600);
  await canvasCheck(section, 'xl');
  const xlState = await state();
  const xlUi = await getIntroUi();
  states.desktopXL = xlState;
  const xlOverflow = await overflowInfo();
  const xlOverlaps = overlapProblems(xlUi, [['title', 'replay'], ['title', 'launcher'], ['replay', 'launcher'], ['title', 'hint'], ['title', 'corner'], ['hint', 'corner']]);
  record(section, 'desktop-xl-overflow', '1920×1080：无页面滚动溢出、finale 状态保持、标题/树右移/launcher/replay 正常、无重叠',
    Boolean(overflowProblems(xlOverflow).length === 0 && xlState?.ready === true && xlState?.introComplete === true && Math.abs(Number(xlState?.treeOffsetX) - 4.9) <= 0.4 && xlUi?.title?.visible && xlUi?.corner?.visible && xlOverlaps.length === 0),
    `${overflowProblems(xlOverflow).join('；') || '无溢出'}；state.ready=${xlState?.ready}, introComplete=${xlState?.introComplete}, treeOffsetX=${fmt(xlState?.treeOffsetX)}；overlaps=${xlOverlaps.join(',') || '无'}；ui=${uiSummary(xlUi)}`);
  const xlShot = await capture('desktop-1920x1080.png', { section, expected: { width: 1920, height: 1080 } });
  nonBlackCheck(section, 'desktop-xl-non-black', '1920×1080 画面非全黑', xlShot.stats);
  treeBodyCheck(section, 'desktop-xl-tree', '1920×1080 树体已渲染且位于右侧（树冠区域暖金/亮部）', xlShot.stats, { expectWarm: true });
  recordClean(section, 'desktop-xl-clean', '1920×1080 切换过程无 console.error / pageerror / 网络失败', xlMark);
  await setViewport({ width: 1440, height: 900, mobile: false, touch: false });
  await sleep(1000);

  const fallbackControls = desktopActLog.filter((item) => !item.method || item.method === 'js-fallback' || item.method === 'none');
  record(section, 'desktop-pointer-controls', '桌面关键控件均可由真实鼠标事件触发（不依赖 JS click 兜底）',
    fallbackControls.length === 0,
    `鼠标日志：${desktopActLog.map((item) => `${item.control}=${item.method}`).join(', ')}${fallbackControls.length ? `；JS 兜底：${fallbackControls.map((i) => i.control).join(', ')}` : ''}`);

  states.desktopFinal = await state();
  const finalClean = recordClean(section, 'desktop-final-clean', '桌面全流程无 console.error / pageerror / 404 / 网络失败', sectionMark);
  observe(`桌面结束状态：${snap(states.desktopFinal)}；favicon 404=${finalClean.favicon.length}`);
  observe(`桌面段耗时 ${((Date.now() - sectionStart) / 1000).toFixed(1)}s`);
}

/* ═════════════════════════════════════════════════════════════════════════
 * 段：mobile（390×844，触摸；基线 = ?quality=high&adaptive=0&intro=0 直达 finale）
 *   移动端 finale：树保持居中、标题在顶部、粒子祝福语在树下方、面板默认收起、launcher/replay 右上。
 * ═════════════════════════════════════════════════════════════════════════ */
async function runMobile() {
  const section = 'mobile';
  const sectionStart = Date.now();
  await setViewport({ width: 390, height: 844, mobile: true, touch: true });
  await setReducedMotion('no-preference');
  const url = pageUrl({ quality: 'high', adaptive: '0', intro: '0' });
  report.parameters.mobile = { url, width: 390, height: 844, deviceScaleFactor: 1, mobile: true, touch: true, intro: '0' };
  const sectionMark = mark();
  const nav = await navigate(url, 'mobile-load', { sampleLoader: true, loaderShotName: 'mobile-loader.png' });
  record(section, 'mobile-loader-shot', '已捕获移动端加载遮罩截图 qa/mobile-loader.png（可选）',
    Boolean(nav.loaderShot?.img), nav.loaderShot?.img ? `${nav.loaderShot.img.width}×${nav.loaderShot.img.height}` : '未在 loader 可见窗口内截到（不影响主验收）', { severity: 'P2' });
  if (nav.loader) observe(`移动端加载中捕获到 #loader（${nav.loader.width}×${nav.loader.height}）：${nav.loader.text}`);
  else observe('移动端加载轮询窗口内未捕获到可见的 #loader');
  const ready = await waitReady();
  if (!ready) {
    const debug = await pageDebug();
    record(section, 'mobile-ready', '移动端应用就绪（?intro=0 直达 finale）', false, `超时 ${READY_TIMEOUT}ms；${JSON.stringify(debug).slice(0, 1000)}`, { severity: 'P0' });
    recordClean(section, 'mobile-load-clean', '移动端加载阶段无错误', nav.mark);
    await safeCapture('mobile-failed.png', section);
    return;
  }
  record(section, 'mobile-ready', '移动端应用就绪（?intro=0 直达 finale：ready / loader 隐藏 / canvas 可见）', true, `${((Date.now() - sectionStart) / 1000).toFixed(1)}s`);
  await sleep(STABLE_MS);

  const loaderInfo = await evaluate(LOADER_EXPR).catch(() => null);
  record(section, 'mobile-loader-hidden', '移动端 #loader 自动消失', Boolean(loaderInfo && !loaderInfo.visible),
    loaderInfo ? (loaderInfo.present ? JSON.stringify({ display: loaderInfo.display, visibility: loaderInfo.visibility, opacity: loaderInfo.opacity }) : '已从 DOM 移除') : '无法读取');
  const titleInfo = await evaluate(TITLE_EXPR).catch(() => null);
  let h1 = await evaluate(H1_EXPR).catch(() => null);
  if (!h1?.visible) {
    await waitFor(H1_VISIBLE_EXPR, 6000, 150);
    h1 = await evaluate(H1_EXPR).catch(() => null);
    observe('移动端 h1 在 ready+STABLE 后延迟可见（等待 reveal 动画）');
  }
  const vw = await evaluate('innerWidth').catch(() => 390);
  const vh = await evaluate('innerHeight').catch(() => 844);
  const titleInView = Boolean(h1 && !h1.missing && h1.rect.x >= -1 && h1.rect.y >= -1 && h1.rect.x + h1.rect.w <= vw + 1 && h1.rect.y + h1.rect.h <= vh + 1);
  record(section, 'mobile-title', '移动端标题含「星光粒子圣诞树」、可见、字号 ≥ 18px、完整不截断',
    Boolean(titleInfo?.title?.includes('星光粒子圣诞树') && titleInfo?.h1?.includes('星光粒子圣诞树') && h1?.visible && h1.fontSize >= 18 && titleInView && !h1.clipped),
    JSON.stringify({ title: titleInfo?.title, h1: h1?.text, fontSize: h1?.fontSize, rect: h1?.rect, visible: h1?.visible, clipped: h1?.clipped, color: h1?.color, viewport: `${vw}×${vh}` }));
  if (h1 && !h1.missing) {
    const rgb = (h1.color || '').match(/\d+(\.\d+)?/g)?.map(Number) || [];
    if (rgb.length >= 3) {
      const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
      record(section, 'mobile-title-contrast', '移动端标题文字足够亮（对深色背景可读）', lum >= 0.4, `h1 color=${h1.color}（相对亮度 ${lum.toFixed(2)}）`, { severity: 'P2' });
    }
  }
  recordClean(section, 'mobile-load-clean', '移动端加载阶段无 console.error / pageerror / 404 / 网络失败', nav.mark);

  /* intro=0 finale 状态 + UI（面板收起、树居中、标题/祝福语/launcher/replay/hint 可见、skip 隐藏） */
  const mState0 = await state();
  const mUi0 = await getIntroUi();
  states.mobileInitial = mState0;
  record(section, 'mobile-intro0-finale', '移动端 ?intro=0 直达 finale：introComplete/introMode=finale/跳过标记；树居中 treeOffsetX≈0；祝福语 1；标题可见；面板收起；fitWidth 13.2 下相机拉远（cameraDistance≈41.5，树约缩小 10%）',
    Boolean(mState0 && mState0.introComplete === true && introModeOf(mState0) === 'finale' && mState0.introPlaying === false && mState0.introSkipped === true && Math.abs(Number(mState0.treeOffsetX)) <= 0.1 && Number(mState0.greetingProgress) >= 0.999 && Number(mState0.layoutProgress) >= 0.999 && Number(mState0.cameraDistance) >= 39.5 && Number(mState0.cameraDistance) <= 44 && mUi0?.title?.visible && !mUi0?.panelOpen),
    `${snap(mState0)}；cameraDistance=${fmt(mState0?.cameraDistance)}；ui: ${uiSummary(mUi0)}`);
  const mOverlaps0 = overlapProblems(mUi0, [['title', 'replay'], ['title', 'launcher'], ['replay', 'launcher'], ['title', 'hint'], ['title', 'corner'], ['hint', 'corner']]);
  const mWithin0 = ['title', 'h1', 'replay', 'launcher', 'hint'].every((key) => !mUi0?.[key]?.visible || inViewport(mUi0[key].rect, 390, 844, 3));
  const mOverflow0 = Boolean(mUi0?.scroll && mUi0.scroll.htmlW <= 391 && mUi0.scroll.htmlH <= 845 && mUi0.scroll.bodyW <= 391 && mUi0.scroll.bodyH <= 845);
  record(section, 'mobile-finale-ui', '移动端 finale UI：标题/launcher/replay/hint 可见、skip 隐藏、不重叠、在视口内、无溢出',
    Boolean(mUi0?.title?.visible && mUi0?.h1?.visible && !mUi0?.skip?.visible && mUi0?.replay?.visible && mUi0?.launcher?.visible && mUi0?.hint?.visible && mOverlaps0.length === 0 && mWithin0 && mOverflow0),
    `${uiSummary(mUi0)}；overlaps=${mOverlaps0.join(',') || '无'}；within=${mWithin0}；overflowOk=${mOverflow0}；rects: title=${JSON.stringify(mUi0?.title?.rect)}, launcher=${JSON.stringify(mUi0?.launcher?.rect)}, replay=${JSON.stringify(mUi0?.replay?.rect)}, hint=${JSON.stringify(mUi0?.hint?.rect)}, corner=${JSON.stringify(mUi0?.corner?.rect)}`);

  /* 溢出（面板收起时） */
  const overflowClosed = await overflowInfo();
  record(section, 'mobile-no-overflow', '移动端面板收起时无横向/纵向滚动溢出',
    overflowProblems(overflowClosed).length === 0 && overflowClosed?.htmlOverflow === 'hidden',
    overflowProblems(overflowClosed).join('；') || `无溢出；html.overflow=${overflowClosed?.htmlOverflow}, body.overflow=${overflowClosed?.bodyOverflow}, inner=${overflowClosed?.innerWidth}×${overflowClosed?.innerHeight}`);
  await canvasCheck(section, 'mobile');

  /* 面板默认收起 / launcher */
  const ps0 = await panelState();
  record(section, 'mobile-panel-default-collapsed', '移动端面板默认收起，launcher 可见',
    Boolean(ps0.exists && ps0.collapsed && ps0.launcherVisible),
    `panel visible=${ps0.visible}, ratio=${ps0.ratio}, collapsed=${ps0.collapsed}, launcherVisible=${ps0.launcherVisible}, launcherRect=${JSON.stringify(ps0.launcherRect)}`);
  if (ps0.launcherRect) {
    record(section, 'mobile-launcher-touch', '移动端 launcher 触控目标 ≥ 40×40px',
      ps0.launcherRect.w >= 40 && ps0.launcherRect.h >= 40, `launcher ${ps0.launcherRect.w}×${ps0.launcherRect.h}px`, { severity: 'P2' });
  }

  /* mobile-golden：默认自动旋转开启 + finale 构图 + 面板收起（默认状态实拍；随后再开面板做交互） */
  await sleep(900);
  const goldenShot = await capture('mobile-golden.png', { section, expected: { width: 390, height: 844 }, meta: { captureMethod: 'Page.captureScreenshot(mobile finale, panel closed, autoRotate on)' } });
  nonBlackCheck(section, 'mobile-golden-non-black', '移动端 golden finale 画面非全黑', goldenShot.stats);
  treeBodyCheck(section, 'mobile-golden-tree', '移动端 golden finale 树体已渲染（居中；树冠区域暖金/亮部启发式）', goldenShot.stats, { expectWarm: true, mobile: true });
  record(section, 'mobile-tree-scale', '移动端 tree 缩小：相机距离由旧版 ~37.4 拉远到 ~41.5（fitWidth 13.2，±0.8 容差）且树冠区域仍清晰',
    Boolean(mState0 && Number(mState0.cameraDistance) >= 39.5 && Number(mState0.cameraDistance) <= 44 && goldenShot.stats && goldenShot.stats.regions.mobileTree.brightFrac >= 0.2 && goldenShot.stats.regions.mobileTree.warmFrac >= 0.05),
    `cameraDistance=${fmt(mState0?.cameraDistance)}（旧版 37.40）；mobileTree bright=${goldenShot.stats ? (goldenShot.stats.regions.mobileTree.brightFrac * 100).toFixed(1) : '?'}% warm=${goldenShot.stats ? (goldenShot.stats.regions.mobileTree.warmFrac * 100).toFixed(1) : '?'}% mean=${goldenShot.stats?.regions?.mobileTree?.meanLuma}`);
  regionCheck(section, 'mobile-golden-greeting', '移动端 finale 祝福语带（mobileGreeting 区域，x 0.26–0.74 / y 0.81–0.93）有暖金粒子（区域含少量光池金边，仅辅助；可读性/尺寸以目检与测量记录为准）', goldenShot.stats?.regions?.mobileGreeting, { minBright: 0.2, minWarm: 0.004, severity: 'P2', regionName: 'mobileGreeting' });
  const mTreeBox = warmBandStats(goldenShot.img, { x0: 60, y0: 120, x1: 330, y1: 665 });
  const mGreetBox = warmBandStats(goldenShot.img, { x0: 70, y0: 655, x1: 320, y1: 800 });
  observe(`移动端 finale 测量（近似）：cameraDistance=${fmt(mState0?.cameraDistance)}；树区暖金包围盒≈${JSON.stringify(mTreeBox)}（含装饰/光池上缘）；祝福语带暖金包围盒≈${JSON.stringify(mGreetBox)}（含少量光池金边，仅记录）；hint=${JSON.stringify(mUi0?.hint?.rect)} corner=${JSON.stringify(mUi0?.corner?.rect)}`);

  /* 打开面板（触摸） */
  const mobileActLog = [];
  const openAct = await act('#panel-launcher', async () => (await panelState()).open, { touch: true, timeout: 6000 });
  mobileActLog.push({ control: 'panel-launcher', methods: openAct.method, ok: openAct.ok });
  await sleep(600);
  let psOpen = await panelState();
  let openRecovery = '';
  if (!psOpen.open) {
    await jsClick('#panel-launcher');
    const recovered = await waitPanel((ps) => ps.open, 6000);
    await sleep(600);
    psOpen = await panelState();
    openRecovery = recovered ? 'JS 兜底可打开（真实触摸/鼠标未打开，需排查点击目标/层级）' : 'JS 兜底也未打开';
    observe(`移动端面板：${openRecovery}`);
  }
  const realOpenOk = Boolean(openAct.ok && psOpen.open);
  record(section, 'mobile-panel-open', '真实触摸 launcher 可打开面板（finale → 面板展开）',
    realOpenOk, `method=${openAct.method}, attempts=${JSON.stringify(openAct.attempts)}, panel open=${psOpen.open}, ratio=${psOpen.ratio}, rect=${JSON.stringify(psOpen.rect)}, ariaHidden=${psOpen.ariaHidden}, launcherExpanded=${psOpen.launcherExpanded}${openRecovery ? `；${openRecovery}` : ''}`);
  const panelInView = Boolean(psOpen.exists && psOpen.open && psOpen.rect.x >= -2 && psOpen.rect.y >= -2 && psOpen.rect.x + psOpen.rect.w <= vw + 2 && psOpen.rect.y + psOpen.rect.h <= vh + 2);
  record(section, 'mobile-panel-geometry', '打开后的面板完整位于视口内（抽屉/浮层）', panelInView,
    `panel open=${psOpen.open}, rect=${JSON.stringify(psOpen.rect)}, viewport=${vw}×${vh}, ratio=${psOpen.ratio}`);
  record(section, 'mobile-panel-height', '面板高度不超过约 86vh（不遮住标题/树顶）', Boolean(psOpen.open && psOpen.rect && psOpen.rect.h <= vh * 0.86),
    `panel open=${psOpen.open}, h=${psOpen.rect?.h} / vh ${vh}（${((psOpen.rect?.h / vh) * 100).toFixed(0)}%）, top=${psOpen.rect?.y}`, { severity: 'P2' });
  const overflowOpen = await overflowInfo();
  record(section, 'mobile-panel-no-overflow', '面板打开时页面仍无滚动溢出', overflowProblems(overflowOpen).length === 0,
    overflowProblems(overflowOpen).join('；') || '无溢出', { severity: 'P2' });

  /* 稳定 ID + 触控目标 */
  const idsInfo = await evaluate(`(() => {
    const ids = ${JSON.stringify(REQUIRED_DOM_IDS)};
    return { missing: ids.filter((id) => id !== 'loader' && !document.getElementById(id)), loaderPresent: !!document.getElementById('loader') };
  })()`).catch(() => null);
  record(section, 'mobile-stable-ids', '移动端 DOM 含契约稳定 ID（含 skip-intro / replay-intro）', Boolean(idsInfo && idsInfo.missing.length === 0),
    idsInfo ? (idsInfo.missing.length ? `缺失：${idsInfo.missing.join(', ')}` : '全部存在') : '无法读取');
  const touchTargets = await evaluate(`(() => {
    const resolve = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return { sel, missing: true };
      let target = el;
      if (el.matches('input[type=checkbox], input[type=radio]')) {
        const byFor = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null;
        target = el.closest('.switch-row') || el.closest('label') || byFor || el.closest('[role="switch"]') || el;
      }
      const r = target.getBoundingClientRect();
      return { sel, tag: target.tagName, id: target.id || '', w: Math.round(r.width), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 };
    };
    const list = ['#panel-launcher', '#replay-intro', '#panel-close', '#reset-view', '#auto-rotate', '#snow', '#themes button'];
    return list.map(resolve);
  })()`).catch(() => []);
  if (touchTargets?.length) {
    const themeButtons = await themeState();
    const allSizes = [
      ...touchTargets,
      ...(themeButtons?.buttons || []).map((b, i) => ({ sel: `#themes button[${i}]`, w: b.w, h: b.h, visible: true })),
    ];
    observe(`移动端触控目标尺寸：${allSizes.map((t) => `${t.sel}=${t.w}×${t.h}`).join(', ')}`);
    const small = allSizes.filter((t) => t.visible && (t.w < 40 || t.h < 40));
    record(section, 'mobile-touch-targets', '移动端关键触控目标 ≥ 40px（launcher/replay/close/reset/开关/主题）',
      small.length === 0,
      small.length ? `偏小：${small.map((t) => `${t.sel} ${t.w}×${t.h}`).join(', ')}` : '关键目标均 ≥ 40px', { severity: 'P2' });
  }

  /* 面板打开截图：finale（标题/祝福语/树在背景）+ 抽屉打开 */
  const panelShot = await capture('mobile-panel.png', { section, expected: { width: 390, height: 844 }, meta: { captureMethod: 'Page.captureScreenshot(mobile finale, panel open)' } });
  panelShot.entry.panelOpen = Boolean(psOpen.open);
  nonBlackCheck(section, 'mobile-panel-non-black', '移动端面板打开画面非全黑', panelShot.stats);

  /* 控件可操作 */
  const controlMark = mark();
  const mobileBase = await state();
  const mobileBaseCount = Number(mobileBase?.particleCount);
  await setSlider('density', 60);
  const mDensity = await waitState((st) => Math.abs(Number(st.density) - 0.6) < 0.011 && Number(st.particleCount) > 0 && Number(st.particleCount) < mobileBaseCount * 0.78, 25000);
  await sleep(800);
  const mTexts60 = await readTexts();
  await setSlider('density', 100);
  const mDensityBack = await waitState((st) => Math.abs(Number(st.density) - 1) < 0.011 && Math.abs(Number(st.particleCount) - mobileBaseCount) <= Math.max(1, mobileBaseCount * 0.05), 25000);
  await sleep(800);
  const mTexts100 = await readTexts();
  record(section, 'mobile-density', '移动端密度 60% → 100%：particleCount 变化并可恢复、文本正确',
    Boolean(mDensity && mDensityBack && pct(60).test(mTexts60?.density || '') && pct(100).test(mTexts100?.density || '')),
    `60 → density=${mDensity?.density}, count=${mDensity?.particleCount} (base ${mobileBaseCount}), text="${mTexts60?.density}"；100 → count=${mDensityBack?.particleCount}, text="${mTexts100?.density}"`);

  await setSlider('rotate-speed', 70); await sleep(300);
  const mSpeed = await waitState((st) => Math.abs(Number(st.rotateSpeed) - 0.7) < 0.02, 4000);
  const mSpeedText = await readText('rotate-speed-value');
  await setSlider('rotate-speed', 32); await sleep(300);
  await setSlider('twinkle', 80); await sleep(300);
  const mTwinkle = await waitState((st) => Math.abs(Number(st.twinkle) - 0.8) < 0.02, 4000);
  const mTwinkleText = await readText('twinkle-value');
  await setSlider('twinkle', 65); await sleep(300);
  await setSlider('bloom', 70); await sleep(300);
  const mBloom = await waitState((st) => Math.abs(Number(st.bloom) - 0.7) < 0.02, 4000);
  const mBloomText = await readText('bloom-value');
  await setSlider('bloom', 50); await sleep(300);
  record(section, 'mobile-sliders', '移动端速度/闪烁/辉光滑杆可用：状态与文本回读正确',
    Boolean(mSpeed && mTwinkle && mBloom && pct(70).test(mSpeedText || '') && pct(80).test(mTwinkleText || '') && pct(70).test(mBloomText || '')),
    `speed 70 → ${mSpeed?.rotateSpeed} "${mSpeedText}"；twinkle 80 → ${mTwinkle?.twinkle} "${mTwinkleText}"；bloom 70 → ${mBloom?.bloom} "${mBloomText}"`);

  const mSnowOff = await act('#snow', async () => { const st = await state(); return Boolean(st && st.snow === false); }, { touch: true, timeout: 5000 });
  const mSnowOn = await act('#snow', async () => { const st = await state(); return Boolean(st && st.snow === true); }, { touch: true, timeout: 5000 });
  mobileActLog.push({ control: 'snow', methods: `${mSnowOff.method}/${mSnowOn.method}`, ok: mSnowOff.ok && mSnowOn.ok });
  record(section, 'mobile-snow', '移动端飘雪开关可触摸切换', Boolean(mSnowOff.ok && mSnowOn.ok), `off=${mSnowOff.method}(ok=${mSnowOff.ok}), on=${mSnowOn.method}(ok=${mSnowOn.ok})`);

  const mIce = await selectTheme('ice', { touch: true });
  mobileActLog.push({ control: 'theme-ice', methods: mIce.method, ok: mIce.ok });
  await sleep(900);
  const mIceState = await state();
  const mIceInfo = await themeState();
  const mIceButton = mIceInfo?.buttons?.[themeButtonIndex(mIceInfo, 'ice')];
  record(section, 'mobile-theme-ice', '移动端触摸切换主题 ice：state.theme 与 aria-pressed 正确',
    Boolean(mIce.ok && mIceState?.theme === 'ice' && mIceButton?.pressed === 'true'),
    `method=${mIce.method}, state.theme=${mIceState?.theme}, pressed=${mIceButton?.pressed}`);
  const mGolden = await selectTheme('golden', { touch: true });
  mobileActLog.push({ control: 'theme-golden', methods: mGolden.method, ok: mGolden.ok });
  await sleep(1500);
  record(section, 'mobile-theme-golden', '移动端切回 golden 主题', Boolean(mGolden.ok && (await state())?.theme === 'golden'), `method=${mGolden.method}`);

  const mAutoOff = await act('#auto-rotate', async () => { const st = await state(); return Boolean(st && st.autoRotate === false); }, { touch: true, timeout: 5000 });
  mobileActLog.push({ control: 'auto-rotate', methods: mAutoOff.method, ok: mAutoOff.ok });
  await sleep(500);
  const mAutoState = await state();
  record(section, 'mobile-autorotate-off', '移动端触摸关闭自动旋转（为静帧截图/交互做准备）',
    Boolean(mAutoOff.ok && mAutoState?.autoRotate === false), `method=${mAutoOff.method}, autoRotate=${mAutoState?.autoRotate}`);

  const mDistBefore = (await state())?.cameraDistance;
  const mReset = await act('#reset-view', async () => { const st = await state(); return Boolean(st && mDistBefore && Math.abs(Number(st.cameraDistance) - mDistBefore) <= Math.max(0.05, mDistBefore * 0.02)); }, { touch: true, timeout: 5000 });
  mobileActLog.push({ control: 'reset-view', methods: mReset.method, ok: mReset.ok });
  record(section, 'mobile-reset-view', '移动端「复位视角」按钮可触摸点击且无异常',
    Boolean(mReset.ok), `method=${mReset.method}, cameraDistance ${fmt(mDistBefore)} → ${fmt((await state())?.cameraDistance)}`, { severity: 'P2' });
  recordClean(section, 'mobile-controls-clean', '移动端控件操作无 console.error / pageerror / 网络失败', controlMark);

  /* 关闭面板 → 再次校验 finale UI（面板收起、标题/祝福语/launcher/replay 可见） */
  const closeMark = mark();
  const closeAct = await act('#panel-close', async () => (await panelState()).collapsed, { touch: true, timeout: 6000 });
  mobileActLog.push({ control: 'panel-close', methods: closeAct.method, ok: closeAct.ok });
  await sleep(750);
  const psClosed = await panelState();
  record(section, 'mobile-panel-close', '触摸 #panel-close 可关闭面板，launcher 重新出现',
    Boolean(closeAct.ok && psClosed.collapsed && psClosed.launcherVisible),
    `method=${closeAct.method}, attempts=${JSON.stringify(closeAct.attempts)}, panel visible=${psClosed.visible}, ratio=${psClosed.ratio}, launcherVisible=${psClosed.launcherVisible}`);
  recordClean(section, 'mobile-close-clean', '关闭面板过程无错误', closeMark);
  const pointerFallback = mobileActLog.filter((item) => item.methods.split('/').every((m) => m === 'js-fallback' || m === 'none'));
  const pointerMouse = mobileActLog.filter((item) => item.methods.includes('mouse-fallback'));
  record(section, 'mobile-pointer-controls', '移动端关键控件均可由真实触摸/指针事件触发（不依赖 JS click 兜底）',
    pointerFallback.length === 0,
    `触摸日志：${mobileActLog.map((item) => `${item.control}=${item.methods}`).join(', ')}${pointerMouse.length ? `；使用鼠标兜底：${pointerMouse.map((i) => i.control).join(', ')}` : ''}`);

  await sleep(1000);
  const mAfterClose = await state();
  const mUiAfter = await getIntroUi();
  const mOverlapsAfter = overlapProblems(mUiAfter, [['title', 'replay'], ['title', 'launcher'], ['replay', 'launcher'], ['title', 'hint'], ['title', 'corner'], ['hint', 'corner']]);
  record(section, 'mobile-finale-after-close', '关闭面板后回到 finale：标题/launcher/replay/hint 可见、skip 隐藏、树居中、祝福语完成、无重叠',
    Boolean(mAfterClose?.introComplete === true && mUiAfter?.title?.visible && !mUiAfter?.skip?.visible && mUiAfter?.replay?.visible && mUiAfter?.launcher?.visible && mUiAfter?.hint?.visible && !mUiAfter?.panelOpen && Math.abs(Number(mAfterClose?.treeOffsetX)) <= 0.1 && Number(mAfterClose?.greetingProgress) >= 0.999 && mOverlapsAfter.length === 0),
    `state=${snap(mAfterClose)}；ui: ${uiSummary(mUiAfter)}；overlaps=${mOverlapsAfter.join(',') || '无'}`);

  const overflowAfterClose = await overflowInfo();
  record(section, 'mobile-no-overflow-final', '移动端关闭面板后仍无滚动溢出', overflowProblems(overflowAfterClose).length === 0,
    overflowProblems(overflowAfterClose).join('；') || '无溢出');

  /* 再次打开 + Esc 关闭（Esc 为可选行为） */
  let reopen = await act('#panel-launcher', async () => (await panelState()).open, { touch: true, timeout: 4000 });
  if (!reopen.ok) {
    observe(`关闭后首次重新打开未成功（attempts=${JSON.stringify(reopen.attempts)}），1.2s 后重试一次`);
    await sleep(1200);
    reopen = await act('#panel-launcher', async () => (await panelState()).open, { touch: true, timeout: 4000 });
  }
  await sleep(700);
  const reopenedPanel = await panelState();
  record(section, 'mobile-panel-reopen', '关闭后再次触摸 launcher 可重新打开面板',
    Boolean(reopen.ok && reopenedPanel.open),
    `method=${reopen.method}, attempts=${JSON.stringify(reopen.attempts)}, panel open=${reopenedPanel.open}, ratio=${reopenedPanel.ratio}, rect=${JSON.stringify(reopenedPanel.rect)}`);
  if (reopen.ok && reopenedPanel.open) {
    await pressKey('Escape', 'Escape', 27);
    const escClosed = await waitFor(`(() => {
      const p = document.querySelector('#panel');
      if (!p) return true;
      const r = p.getBoundingClientRect();
      const cs = getComputedStyle(p);
      const vw = innerWidth, vh = innerHeight;
      const ix = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
      const iy = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const ratio = (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.05 || !(r.width > 0 && r.height > 0)) ? 0 : (ix * iy) / Math.max(1, r.width * r.height);
      return ratio < 0.12;
    })()`, 3500, 200);
    record(section, 'mobile-esc-close', '按 Esc 关闭移动端面板（可选）', Boolean(escClosed),
      escClosed ? 'Esc 可关闭抽屉' : 'Esc 未关闭面板（可选行为）', { severity: 'P2' });
    if (!escClosed) {
      await act('#panel-close', async () => (await panelState()).collapsed, { touch: true, timeout: 5000 });
      await sleep(400);
    }
  } else {
    observe('Esc 测试跳过：面板未能重新打开');
  }

  states.mobileFinal = await state();
  const finalClean = recordClean(section, 'mobile-final-clean', '移动端全流程无 console.error / pageerror / 404 / 网络失败', sectionMark);
  observe(`移动端结束状态：${snap(states.mobileFinal)}；favicon 404=${finalClean.favicon.length}`);
  observe(`移动端段耗时 ${((Date.now() - sectionStart) / 1000).toFixed(1)}s`);
  await setViewport({ width: 1440, height: 900, mobile: false, touch: false });
}

/* ═════════════════════════════════════════════════════════════════════════
 * 段：low（?quality=low&adaptive=0&intro=0，finale 构图 + 面板默认收起）
 * ═════════════════════════════════════════════════════════════════════════ */
async function runLow() {
  const section = 'low';
  const sectionStart = Date.now();
  await setViewport({ width: 1440, height: 900, mobile: false, touch: false });
  await setReducedMotion('no-preference');
  let highBaseline = Number(states.desktopInitial?.particleCount) || null;
  if (!highBaseline) {
    const highUrl = pageUrl({ quality: 'high', adaptive: '0', intro: '0' });
    report.parameters.lowBaselineHigh = { url: highUrl };
    const navHigh = await navigate(highUrl, 'low-high-baseline');
    const readyHigh = await waitReady();
    if (readyHigh) {
      await sleep(1400);
      const highState = await state();
      highBaseline = Number(highState?.particleCount) || null;
      states.lowBaselineHigh = highState;
      recordClean(section, 'low-baseline-clean', '（low 段前置）high 基线加载无错误', navHigh.mark);
    } else {
      observe('low 段前置 high 基线加载未就绪');
    }
  }
  const url = pageUrl({ quality: 'low', adaptive: '0', intro: '0' });
  report.parameters.low = { url, width: 1440, height: 900, quality: 'low', adaptive: '0', intro: '0' };
  const markStart = mark();
  const nav = await navigate(url, 'low-load');
  const ready = await waitReady();
  if (!ready) {
    const debug = await pageDebug();
    record(section, 'low-ready', '低画质应用就绪（?intro=0 直达 finale）', false, `超时；${JSON.stringify(debug).slice(0, 1000)}`, { severity: 'P0' });
    await safeCapture('low-failed.png', section);
    return;
  }
  record(section, 'low-ready', '低画质应用就绪（?intro=0 直达 finale）', true, `${((Date.now() - sectionStart) / 1000).toFixed(1)}s`);
  await sleep(STABLE_MS);
  const s0 = await state();
  const ui0 = await getIntroUi();
  states.lowInitial = s0;
  record(section, 'low-state', '低画质状态：tier=low、density=1、有粒子；?intro=0 finale（树右移/标题/祝福语/面板收起）',
    Boolean(s0 && s0.tier === 'low' && Math.abs(Number(s0.density) - 1) < 0.001 && Number(s0.particleCount) > 500 && s0.introComplete === true && introModeOf(s0) === 'finale' && s0.introSkipped === true && Math.abs(Number(s0.treeOffsetX) - 4.9) <= 0.4 && Number(s0.greetingProgress) >= 0.999 && ui0?.title?.visible && !ui0?.panelOpen),
    `${snap(s0)}；ui: ${uiSummary(ui0)}`);
  if (highBaseline) {
    const lowCount = Number(s0?.particleCount);
    const ratio = lowCount / highBaseline;
    record(section, 'low-particle-count', '低画质粒子数明显少于 high（≤ 70%）',
      Number.isFinite(ratio) && ratio <= 0.7 && ratio > 0.1,
      `low=${lowCount}, high=${highBaseline}, ratio=${Number.isFinite(ratio) ? ratio.toFixed(3) : 'n/a'}（预期约 0.4）`);
  } else {
    record(section, 'low-particle-count', '低画质粒子数明显少于 high', false, '未取得 high 基线粒子数（desktop 段未运行且前置加载失败）');
  }
  const lowUiOverlaps = overlapProblems(ui0, [['title', 'replay'], ['title', 'launcher'], ['replay', 'launcher'], ['title', 'hint'], ['title', 'corner'], ['hint', 'corner']]);
  const lowWithin = ['title', 'h1', 'replay', 'launcher', 'hint'].every((key) => !ui0?.[key]?.visible || inViewport(ui0[key].rect, 1440, 900, 3));
  const lowOverflow = Boolean(ui0?.scroll && ui0.scroll.htmlW <= 1441 && ui0.scroll.htmlH <= 901 && ui0.scroll.bodyW <= 1441 && ui0.scroll.bodyH <= 901);
  record(section, 'low-finale-ui', '低画质 finale UI：标题/launcher/replay/hint 可见、skip 隐藏、面板收起、无重叠/溢出',
    Boolean(ui0?.title?.visible && !ui0?.skip?.visible && ui0?.replay?.visible && ui0?.launcher?.visible && ui0?.hint?.visible && !ui0?.panelOpen && lowUiOverlaps.length === 0 && lowWithin && lowOverflow),
    `${uiSummary(ui0)}；overlaps=${lowUiOverlaps.join(',') || '无'}；within=${lowWithin}；overflowOk=${lowOverflow}`);
  // low-quality.png：finale、面板收起、默认自动旋转（默认状态实拍）
  const shot = await capture('low-quality.png', { section, expected: { width: 1440, height: 900 }, meta: { captureMethod: 'Page.captureScreenshot(low finale, panel closed, autoRotate on)' } });
  nonBlackCheck(section, 'low-non-black', '低画质画面非全黑', shot.stats);
  treeBodyCheck(section, 'low-tree', '低画质树体已渲染且位于右侧（树冠区域暖金/亮部启发式）', shot.stats, { expectWarm: true, minBright: 0.045, minWarm: 0.005 });
  regionCheck(section, 'low-greeting', '低画质 finale 左侧粒子祝福语（区域启发式，低画质下略暗）', shot.stats?.regions?.introGreeting, { minBright: 0.008, minWarm: 0.003, severity: 'P2', regionName: 'introGreeting' });
  await canvasCheck(section, 'low');

  /* 打开面板：验证 #quality-badge 可见；额外截 low-quality-panel.png 作为轻量徽标证据 */
  const openAct = await act('#panel-launcher', async () => (await panelState()).open, { timeout: 8000 });
  await sleep(650);
  const psOpen = await panelState();
  record(section, 'low-panel-open', '低画质 finale 真实点击 launcher 打开面板', Boolean(openAct.ok && psOpen.open), `method=${openAct.method}, panel open=${psOpen.open}, ratio=${psOpen.ratio}`);
  const badge = await evaluate(`(() => {
    const el = document.querySelector('#quality-badge');
    if (!el) return { exists: false };
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return { exists: true, visible: cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05 && r.width > 0 && r.height > 0, text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80) };
  })()`).catch(() => null);
  if (badge?.exists) {
    record(section, 'low-quality-badge', '低画质时 #quality-badge 可见并提示轻量档', badge.visible, JSON.stringify(badge), { severity: 'P2' });
  } else {
    observe('未找到 #quality-badge（契约允许无则忽略）');
  }
  const panelShot = await safeCapture('low-quality-panel.png', section);
  if (panelShot?.stats) nonBlackCheck(section, 'low-panel-non-black', '低画质面板打开画面非全黑', panelShot.stats);
  const closeAct = await act('#panel-close', async () => (await panelState()).collapsed, { timeout: 8000 });
  await sleep(600);
  if (!closeAct.ok) observe('低画质面板关闭未确认成功');
  const goldenImg = savedImages.get('desktop-golden.png');
  if (goldenImg && shot.img) {
    const diff = imageDiff(goldenImg, shot.img);
    observe(`low vs high(golden) 差异：meanAbsDiff=${diff?.meanAbsDiff}, changedFrac=${diff ? (diff.changedFrac * 100).toFixed(2) : '?'}%；low 亮部=${(shot.stats.brightFrac * 100).toFixed(2)}%`);
  }
  const finalClean = recordClean(section, 'low-final-clean', '低画质全流程无 console.error / pageerror / 404 / 网络失败', markStart);
  states.lowFinal = await state();
  observe(`低画质结束状态：${snap(states.lowFinal)}；favicon 404=${finalClean.favicon.length}`);
  observe(`低画质段耗时 ${((Date.now() - sectionStart) / 1000).toFixed(1)}s`);
}

/* ═════════════════════════════════════════════════════════════════════════
 * 段：auto（?intro=0；默认画质自动判定 + adaptive；另测 ?theme=ice&intro=0）
 * ═════════════════════════════════════════════════════════════════════════ */
async function runAuto() {
  const section = 'auto';
  const sectionStart = Date.now();
  await setViewport({ width: 1440, height: 900, mobile: false, touch: false });
  await setReducedMotion('no-preference');
  const url = pageUrl({ intro: '0' });
  report.parameters.auto = { url, width: 1440, height: 900, note: 'intro=0 直达 finale；quality 自动判定 + adaptive 开启（SwiftShader 判定 low 并可能降档）' };
  const markStart = mark();
  const nav = await navigate(url, 'auto-load');
  const ready = await waitReady();
  if (!ready) {
    const debug = await pageDebug();
    record(section, 'auto-ready', '默认（auto）模式应用就绪', false, `超时；${JSON.stringify(debug).slice(0, 1000)}`, { severity: 'P0' });
    await safeCapture('auto-failed.png', section);
    return;
  }
  record(section, 'auto-ready', '默认（auto）模式应用就绪（?intro=0 直达 finale）', true, `${((Date.now() - sectionStart) / 1000).toFixed(1)}s`);
  await sleep(1800);
  const s1 = await state();
  const ui1 = await getIntroUi();
  states.autoInitial = s1;
  record(section, 'auto-state', '默认模式：ready、tier 合法（high/medium/low）、有粒子；?intro=0 finale（标题可见/面板收起/skip 隐藏）',
    Boolean(s1 && s1.ready === true && ['high', 'medium', 'low'].includes(s1.tier) && Number(s1.particleCount) > 0 && s1.introComplete === true && introModeOf(s1) === 'finale' && s1.introSkipped === true && ui1?.title?.visible && !ui1?.skip?.visible && ui1?.replay?.visible && !ui1?.panelOpen),
    `${snap(s1)}；ui: ${uiSummary(ui1)}`);
  observe(`auto 初始 tier=${s1?.tier}, quality=${s1?.quality ?? 'n/a'}, adaptiveLevel=${s1?.adaptiveLevel ?? 'n/a'}, particleCount=${s1?.particleCount}, fps=${fmt(s1?.fps)}`);
  await sleep(7000);
  const s2 = await state();
  states.autoAfterAdaptive = s2;
  const canvasAfter = await evaluate(CANVAS_EXPR).catch(() => null);
  record(section, 'auto-adaptive-stable', '默认模式等待自适应窗口后仍存活（ready、canvas 正常、无崩溃）',
    Boolean(s2 && s2.ready === true && canvasAfter?.webgl === true && canvasAfter?.glLost === false),
    `${snap(s2)}；canvas=${canvasAfter ? `${canvasAfter.css.w.toFixed(0)}×${canvasAfter.css.h.toFixed(0)}, buffer ${canvasAfter.buffer.w}×${canvasAfter.buffer.h}` : 'n/a'}`);
  if (s1 && s2 && (s1.tier !== s2.tier || s1.particleCount !== s2.particleCount || s1.adaptiveLevel !== s2.adaptiveLevel)) {
    observe(`自适应发生档位/粒子数变化：tier ${s1.tier}→${s2.tier}, particleCount ${s1.particleCount}→${s2.particleCount}, adaptiveLevel ${s1.adaptiveLevel ?? 'n/a'}→${s2.adaptiveLevel ?? 'n/a'}（auto 模式预期行为）`);
  } else {
    observe('自适应窗口内 tier/particleCount/adaptiveLevel 未变化（SwiftShader 下可能已直接判定低档）');
  }
  const shot = await capture('default-auto.png', { section, expected: { width: 1440, height: 900 }, meta: { captureMethod: 'Page.captureScreenshot(default auto finale, panel closed)' } });
  nonBlackCheck(section, 'auto-non-black', '默认（auto）模式画面非全黑', shot.stats);
  treeBodyCheck(section, 'auto-tree', '默认（auto）模式树体已渲染且位于右侧（树冠区域暖金/亮部启发式）', shot.stats, { expectWarm: true, minBright: 0.035, minWarm: 0.004 });
  await canvasCheck(section, 'auto');
  recordClean(section, 'auto-clean', '默认（auto）模式无 console.error / pageerror / 404 / 网络失败', markStart);

  /* URL 参数：?theme=ice&intro=0（配合 low 加速） */
  const themeMark = mark();
  const themeUrl = pageUrl({ quality: 'low', adaptive: '0', theme: 'ice', intro: '0' });
  report.parameters.urlTheme = { url: themeUrl };
  await navigate(themeUrl, 'auto-theme-param');
  const readyTheme = await waitReady();
  let themeParamOk = false;
  let themeParamDetail = '页面未就绪';
  if (readyTheme) {
    await sleep(1800);
    const st = await state();
    states.themeParam = st;
    const ti = await themeState();
    const iceButton = ti?.buttons?.[themeButtonIndex(ti, 'ice')];
    const tui = await getIntroUi();
    themeParamOk = Boolean(st && st.theme === 'ice' && iceButton?.pressed === 'true' && st.introComplete === true && introModeOf(st) === 'finale' && tui?.title?.visible && !tui?.skip?.visible && tui?.replay?.visible && !tui?.panelOpen);
    themeParamDetail = `state.theme=${st?.theme}, aria-pressed=${iceButton?.pressed}, tier=${st?.tier}, introComplete=${st?.introComplete}, title=${tui?.title?.visible}, panelOpen=${tui?.panelOpen}, text=${JSON.stringify(await readTexts())}`;
  }
  record(section, 'auto-url-theme-param', 'URL 参数 ?theme=ice&intro=0 生效（state.theme、按钮选中态、finale 直达）', themeParamOk, themeParamDetail, { severity: 'P2' });
  recordClean(section, 'auto-theme-param-clean', '?theme=ice&intro=0 加载过程无 console.error / pageerror / 网络失败', themeMark);
  states.autoFinal = await state();
  observe(`auto 段耗时 ${((Date.now() - sectionStart) / 1000).toFixed(1)}s`);
}

/* ═════════════════════════════════════════════════════════════════════════
 * 全局收尾检查
 * ═════════════════════════════════════════════════════════════════════════ */
async function runGlobalChecks() {
  const ext = externalRequestList();
  const uniqueUrls = [...new Set(errors.requests.map((r) => r.url))];
  record('global', 'no-external-requests', '无外部 http(s) / WebSocket 资源请求（仅同源本地资源）', ext.length === 0,
    ext.length ? ext.slice(0, 12).map((e) => `${e.url}（${e.phase}）`).join(' | ') : `共 ${errors.requests.length} 次请求、${uniqueUrls.length} 个 URL，全部同源或 data/blob/about`);
  const favs = new Map();
  for (const item of [...errors.http, ...errors.log]) {
    if (item.url && isFaviconUrl(item.url)) favs.set(item.url, { url: item.url, status: item.status || 404, phase: item.phase });
  }
  if (favs.size) {
    record('global', 'favicon-404', '无 favicon 404（自动请求 /favicon.ico）', false, [...favs.keys()].join(', '), { severity: 'P2' });
  } else {
    observe('未出现 favicon 404');
  }
  /* 必需截图 */
  const required = [];
  for (const sectionName of ['intro', 'desktop', 'mobile', 'low', 'auto']) {
    if (!selected.has(sectionName)) continue;
    for (const [name, width, height, severity] of REQUIRED_SHOTS[sectionName] || []) required.push({ name, width, height, severity, section: sectionName });
  }
  const missing = [];
  for (const item of required) {
    const shot = screenshots.find((s) => s.name === item.name);
    if (!shot) { missing.push(`${item.name}（未生成）`); continue; }
    if (shot.width !== item.width || shot.height !== item.height) missing.push(`${item.name}（${shot.width}×${shot.height}，期望 ${item.width}×${item.height}）`);
    if (item.name === 'mobile-panel.png' && shot.panelOpen !== true) missing.push(`${item.name}（截图时面板未处于打开状态）`);
  }
  record('global', 'required-screenshots', `必需截图齐全且尺寸正确（${required.map((r) => r.name).join(', ') || '本段无要求'}）`,
    missing.length === 0, missing.length ? `问题：${missing.join('；')}` : `共 ${required.length} 张`);
  /* 静态概要 */
  if (staticReport) {
    observe(`静态检查摘要：${staticReport.summary?.passed}/${staticReport.summary?.total} 通过，阻塞失败 ${(staticReport.summary?.blockingFailures || []).join(', ') || '无'}`);
  }
}

/* ═════════════════════════════════════════════════════════════════════════
 * 报告 / 收尾
 * ═════════════════════════════════════════════════════════════════════════ */
function loadManualIssues() {
  if (!existsSync(MANUAL_ISSUES_PATH)) return { issues: [], error: null };
  try {
    const parsed = JSON.parse(readFileSync(MANUAL_ISSUES_PATH, 'utf8'));
    return { issues: Array.isArray(parsed.issues) ? parsed.issues.map((item) => ({ source: 'manual-visual-review', ...item })) : [], error: null };
  } catch (error) {
    return { issues: [], error: safeName(error) };
  }
}
function buildReport() {
  const failedChecks = checks.filter((c) => !c.ok);
  const blockingFailures = failedChecks.filter((c) => c.blocking);
  const autoIssues = failedChecks.map((c) => ({
    severity: c.severity, id: c.id, title: c.name, detail: c.detail, section: c.section,
    source: 'browser-qa', blocking: c.blocking,
  }));
  const manual = loadManualIssues();
  const openManual = manual.issues.filter((i) => !['resolved', 'fixed', 'closed'].includes(String(i.status || 'open').toLowerCase()));
  const manualBlocking = openManual.filter((i) => i.severity === 'P0' || i.severity === 'P1');
  const priority = { P0: 0, P1: 1, P2: 2 };
  const issues = [...autoIssues, ...manual.issues].sort((a, b) => (priority[a.severity] ?? 9) - (priority[b.severity] ?? 9));
  const autoBySeverity = { P0: 0, P1: 0, P2: 0 };
  for (const item of failedChecks) autoBySeverity[item.severity] = (autoBySeverity[item.severity] || 0) + 1;
  const manualOpenBySeverity = { P0: 0, P1: 0, P2: 0 };
  for (const item of openManual) manualOpenBySeverity[item.severity] = (manualOpenBySeverity[item.severity] || 0) + 1;
  return {
    ...report,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAtMs,
    environment: {
      node: process.version, platform: process.platform, arch: process.arch,
      chrome: chromeInfo, baseUrl, viewport: { ...viewport },
    },
    server: serverInfo,
    baseUrl,
    parameters: { ...report.parameters },
    checks,
    observations,
    screenshots,
    state: states,
    consoleErrors: errors.console,
    pageErrors: errors.page,
    logErrors: errors.log,
    consoleWarnings: errors.warn,
    failedRequests: errors.failed.filter(isRelevantFailure),
    abortedRequests: errors.failed.filter((item) => !isRelevantFailure(item)),
    httpErrors: errors.http,
    externalRequests: externalRequestList(),
    faviconErrors: [...faviconSeen.values()],
    network: (() => {
      const byType = {};
      for (const r of errors.requests) byType[r.type || 'Other'] = (byType[r.type || 'Other'] || 0) + 1;
      return {
        requestCount: errors.requests.length,
        uniqueUrls: [...new Set(errors.requests.map((r) => r.url))],
        byType,
        webSockets: errors.webSockets,
      };
    })(),
    static: staticReport,
    manualIssues: manual.issues,
    manualIssuesError: manual.error,
    reportFile: REPORT_FILE,
    fullRun: IS_FULL_RUN,
    issues,
    summary: {
      pass: blockingFailures.length === 0 && manualBlocking.length === 0,
      checks: checks.length,
      passed: checks.length - failedChecks.length,
      failed: failedChecks.length,
      blockingFailures: blockingFailures.map((c) => c.id),
      autoBySeverity,
      manualOpenBySeverity,
      manualOpenP0P1: manualBlocking.length,
      manualIssuesReadError: manual.error,
      sections: [...selected],
      sectionDurations,
      issueCounts: {
        P0: issues.filter((i) => i.severity === 'P0' && !['resolved', 'fixed', 'closed'].includes(String(i.status || 'open').toLowerCase())).length,
        P1: issues.filter((i) => i.severity === 'P1' && !['resolved', 'fixed', 'closed'].includes(String(i.status || 'open').toLowerCase())).length,
        P2: issues.filter((i) => i.severity === 'P2' && !['resolved', 'fixed', 'closed'].includes(String(i.status || 'open').toLowerCase())).length,
      },
    },
  };
}
let startedAtMs = Date.now();
async function writeReport() {
  const built = buildReport();
  await writeFile(REPORT_PATH, `${JSON.stringify(built, null, 2)}\n`, 'utf8');
  return built;
}
async function runSection(name, fn) {
  const start = Date.now();
  console.log(`\n━━━ [${name}] ━━━`);
  try {
    await fn();
  } catch (error) {
    record(name, `${name}-section-error`, `${name} 段流程中断（harness 或页面异常）`, false, `异常：${safeName(error)}${error?.stack ? `\n${String(error.stack).split('\n').slice(0, 4).join('\n')}` : ''}`, { severity: 'P1' });
    console.error(error);
    try { await safeCapture(`${name}-section-error.png`, name); } catch { /* ignore */ }
  }
  sectionDurations[name] = Math.round((Date.now() - start) / 1000);
}
async function onWatchdog() {
  console.error(`\n⚠ 总运行超过硬超时 ${HARD_TIMEOUT_LABEL}，写入部分报告并清理进程…`);
  record('global', 'hard-timeout', `总运行时间未超过硬超时 ${HARD_TIMEOUT_LABEL}`, false, '硬超时触发；后续检查未执行，结果不完整', { severity: 'P0' });
  try { await writeReport(); } catch (error) { console.error('写入部分报告失败：', safeName(error)); }
  await cleanup();
  process.exit(2);
}

/* ═════════════════════════════════════════════════════════════════════════
 * main
 * ═════════════════════════════════════════════════════════════════════════ */
async function main() {
  startedAtMs = Date.now();
  await mkdir(QA_DIR, { recursive: true });
  report.startedAt = new Date(startedAtMs).toISOString();
  console.log(`\n✦ 星光粒子圣诞树 · 无头浏览器 QA`);
  console.log(`  段：${[...selected].join(', ')}；稳定等待 ${STABLE_MS}ms；就绪超时 ${READY_TIMEOUT}ms；硬超时 ${HARD_TIMEOUT_LABEL}；Node ${process.version}`);
  watchdog = setTimeout(onWatchdog, HARD_TIMEOUT_MS);
  process.once('SIGINT', async () => {
    console.error('\n收到 SIGINT，清理并退出…');
    try { await writeReport(); } catch { /* ignore */ }
    await cleanup();
    process.exit(130);
  });

  if (RUN_STATIC) await runStatic();

  const browserSections = ['intro', 'desktop', 'mobile', 'low', 'auto'].filter((s) => selected.has(s));
  if (browserSections.length) {
    const missingEntries = ['index.html', 'src/main.js'].filter((file) => !existsSync(join(ROOT, file)));
    if (missingEntries.length) {
      record('global', 'app-entry-files', '应用入口文件存在（index.html / src/main.js）', false,
        `缺少：${missingEntries.join(', ')}；浏览器检查已跳过`, { severity: 'P0' });
      observe('浏览器 QA 跳过：应用入口尚未就绪（先完成应用，再重新运行）');
    } else {
      await ensureServer();
      await startChrome();
      await setupPage();
      const sectionFns = { intro: runIntro, desktop: runDesktop, mobile: runMobile, low: runLow, auto: runAuto };
      for (const name of browserSections) await runSection(name, sectionFns[name]);
      await runGlobalChecks();
    }
  }

  await writeReport();
  clearTimeout(watchdog);
  await cleanup();
  const final = buildReport();
  console.log(`\n══ 汇总：${final.summary.passed}/${final.summary.checks} 项通过；阻塞失败 ${final.summary.blockingFailures.length} 项；自动失败 P0=${final.summary.autoBySeverity.P0} / P1=${final.summary.autoBySeverity.P1} / P2=${final.summary.autoBySeverity.P2}；人工未关闭 P0/P1=${final.summary.manualOpenP0P1} ══`);
  if (final.summary.blockingFailures.length) console.log(`阻塞项：${final.summary.blockingFailures.join(', ')}`);
  console.log(`报告：qa/${REPORT_FILE}；截图：qa/*.png；耗时 ${(final.durationMs / 1000).toFixed(1)}s`);
  console.log(final.summary.pass ? 'QA_RESULT: PASS' : 'QA_RESULT: FAIL');
  process.exit(final.summary.pass ? 0 : 1);
}

async function setupPage() {
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-reduced-motion', value: 'no-preference' },
      { name: 'prefers-color-scheme', value: 'dark' },
    ],
  });
  installCollectors();
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (isDirectRun) {
  main().catch(async (error) => {
    console.error('\nQA harness 异常退出：', error);
    try { record('global', 'harness-fatal', 'QA harness 正常运行', false, safeName(error), { severity: 'P0' }); } catch { /* ignore */ }
    try { await writeReport(); } catch { /* ignore */ }
    clearTimeout(watchdog);
    await cleanup();
    process.exit(1);
  });
}

export { decodePng, imageStats, imageDiff, CDP };
