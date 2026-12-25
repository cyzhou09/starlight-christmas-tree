#!/usr/bin/env node
/**
 * 单文件离线版验收（file://，不需要本地服务器）
 * ---------------------------------------------------------------------------
 * 用法：
 *   node tests/single-file-check.mjs
 *   node tests/single-file-check.mjs --shots _single_shots
 *
 * 覆盖：
 *   · file:// 直接打开、WebGL2、无网络请求、无 console/page 错误
 *   · 开场自动播放 → 真实点击跳过 → finale 构图/标题/祝福语/按钮
 *   · 面板、四主题、密度、闪烁、辉光、自动旋转、速度、飘雪、滚轮缩放、复位
 *   · 真实点击重播 → 自然播放到 finale
 *   · 390×844 移动端 file:// 直达 finale、抽屉开合、无横向溢出
 * 依赖：Node 22+ 内置 WebSocket、本机 Chrome/Edge；不修改应用源码。
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const singleFile = path.join(root, 'starlight-christmas-tree.html');
const argv = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const shotsDirArg = arg('shots', '');
const shotsDir = shotsDirArg ? path.resolve(process.cwd(), shotsDirArg) : '';

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || '';
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

if (!existsSync(singleFile)) {
  console.error(`缺少 ${path.relative(root, singleFile)}；请先运行 npm run build:single。`);
  process.exit(1);
}
const browser = findBrowser();
if (!browser) {
  console.error('未找到 Chrome/Edge；可设置 CHROME_PATH 后重试。');
  process.exit(1);
}

const baseHref = pathToFileURL(singleFile).href;
const PORT = 9600 + Math.floor(Math.random() * 300);
const profile = await mkdtemp(path.join(tmpdir(), 'xmas-single-'));
if (shotsDir) await mkdir(shotsDir, { recursive: true });
const chrome = spawn(browser, [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--headless=new',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--hide-scrollbars',
  '--mute-audio',
  '--enable-unsafe-swiftshader',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--force-color-profile=srgb',
  '--window-size=1440,900',
  'about:blank',
], { stdio: 'ignore', windowsHide: true });

let exitCode = 0;
let ws = null;
try {
  let info = null;
  for (let i = 0; i < 120 && !info; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) info = await res.json();
    } catch { /* retry */ }
    if (!info) await sleep(150);
  }
  if (!info) throw new Error('Chrome 调试端口未就绪');
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('WebSocket 连接失败'));
  });

  let seq = 0;
  const pending = new Map();
  const consoleErrors = [];
  const pageErrors = [];
  const logErrors = [];
  const requestUrls = [];
  ws.onmessage = (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method === 'Runtime.consoleAPICalled') {
      if (message.params.type === 'error') {
        consoleErrors.push(message.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      }
    } else if (message.method === 'Runtime.exceptionThrown') {
      pageErrors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    } else if (message.method === 'Log.entryAdded') {
      if (message.params.entry.level === 'error') logErrors.push(message.params.entry.text);
    } else if (message.method === 'Network.requestWillBeSent') {
      requestUrls.push(message.params.request.url);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`CDP 超时：${method}`));
      }
    }, 120000);
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result?.value;
  };
  const waitFor = async (expression, label, timeout = 90000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        const value = await evaluate(expression);
        if (value) return value;
      } catch { /* 页面切换中，重试 */ }
      await sleep(250);
    }
    throw new Error(`等待超时：${label}`);
  };
  const state = () => evaluate('window.__XMAS__?.getState?.() ?? null');
  const click = (selector) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
  const setRange = (selector, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.value = ${JSON.stringify(String(value))}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  const waitState = (condition, label, timeout = 30000) => waitFor(
    `(() => { const s = window.__XMAS__?.getState?.() ?? null; return s && (${condition}) ? s : null; })()`,
    label,
    timeout
  );
  const waitBody = (selector, want, label, timeout = 10000) => waitFor(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; const c = getComputedStyle(el); return ${want} ? c.visibility === 'visible' && c.display !== 'none' : (c.visibility === 'hidden' || c.display === 'none'); })()`,
    label,
    timeout
  );
  const waitLoaderHidden = () => waitFor(
    `(() => { const l = document.getElementById('loader'); return !l || l.hidden || getComputedStyle(l).display === 'none'; })()`,
    'loader 隐藏',
    90000
  );
  const shot = async (name) => {
    if (!shotsDir) return;
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await writeFile(path.join(shotsDir, name), Buffer.from(result.data, 'base64'));
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });

  // ── 1. file:// 加载 + 正常自动播放开场 ──────────────────────────────────
  await send('Page.navigate', { url: `${baseHref}?quality=low&adaptive=0` });
  await send('Page.bringToFront');
  const introStart = await waitFor(`(() => { const s = window.__XMAS__?.getState?.() ?? null; if (!s || !s.ready) return null; const l = document.getElementById('loader'); const hidden = !l || l.hidden || getComputedStyle(l).display === 'none'; return hidden && s.introPlaying && s.introElapsed > 0.35 ? s : null; })()`, 'file:// 开场启动', 90000);
  check('file:// 直接打开并开始开场', Boolean(introStart && introStart.introPlaying), `introElapsed=${introStart?.introElapsed?.toFixed?.(2)}s`);
  check('低画质自动选择正常', introStart?.tier === 'low', `tier=${introStart?.tier}`);
  const webgl = await evaluate(`(() => { const c = document.getElementById('scene-canvas'); return Boolean(c && (c.getContext('webgl2') || c.getContext('webgl'))); })()`);
  check('WebGL 画布可创建', webgl);
  await sleep(900);
  const introLater = await state();
  check('开场计时在推进', Number.isFinite(introLater?.introElapsed) && introLater.introElapsed > introStart.introElapsed + 0.25, `${introStart.introElapsed?.toFixed?.(2)} → ${introLater?.introElapsed?.toFixed?.(2)}s`);
  const introUi = await evaluate(`(() => { const css = (sel) => { const el = document.querySelector(sel); if (!el) return 'missing'; const c = getComputedStyle(el); return c.visibility + '/' + c.display; }; return { title: css('.title'), skip: css('#skip-intro'), launcher: css('#panel-launcher'), replay: css('#replay-intro'), panelOpen: document.body.classList.contains('is-panel-open') }; })()`);
  check('开场只显示「跳过开场」', introUi.title.startsWith('hidden') && introUi.skip.startsWith('visible') && introUi.launcher.startsWith('hidden') && introUi.replay.startsWith('hidden') && !introUi.panelOpen, JSON.stringify(introUi));

  // ── 2. 真实点击跳过 → finale ─────────────────────────────────────────────
  await click('#skip-intro');
  const finale = await waitState(`s.introComplete === true && s.introMode === 'finale'`, '跳过到 finale');
  await sleep(650);
  const finaleUi = await evaluate(`(() => { const css = (sel) => { const el = document.querySelector(sel); if (!el) return 'missing'; const c = getComputedStyle(el); return c.visibility + '/' + c.display; }; return { title: css('.title'), skip: css('#skip-intro'), launcher: css('#panel-launcher'), replay: css('#replay-intro'), panelOpen: document.body.classList.contains('is-panel-open') }; })()`);
  check('点击跳过后进入 finale', finale.introComplete && finale.introMode === 'finale' && finale.treeOffsetX > 1, `treeOffsetX=${finale.treeOffsetX?.toFixed?.(2)}`);
  check('finale 标题/按钮/面板状态正确', finaleUi.title.startsWith('visible') && finaleUi.launcher.startsWith('visible') && finaleUi.replay.startsWith('visible') && finaleUi.skip.startsWith('hidden') && !finaleUi.panelOpen, JSON.stringify(finaleUi));
  await shot('desktop-finale.png');

  // ── 3. 面板 + 全部控件 ────────────────────────────────────────────────────
  await click('#panel-launcher');
  await waitFor(`document.body.classList.contains('is-panel-open')`, '面板打开');
  await sleep(450);
  check('点击 launcher 打开面板', await evaluate(`document.body.classList.contains('is-panel-open') && !document.getElementById('panel').inert`));

  let themesOk = true;
  const themeDetails = [];
  for (const id of ['ice', 'classic', 'aurora', 'golden']) {
    const clicked = await click(`.theme-card[data-theme="${id}"]`);
    try {
      await waitState(`s.theme === '${id}'`, `主题 ${id}`, 8000);
      const themeState = await evaluate(` ({ html: document.documentElement.dataset.theme, pressed: document.querySelector('.theme-card[data-theme="${id}"]')?.getAttribute('aria-pressed') }) `);
      if (!clicked || themeState.html !== id || themeState.pressed !== 'true') themesOk = false;
      themeDetails.push(`${id}${clicked && themeState.html === id ? '✓' : '✗'}`);
    } catch {
      themesOk = false;
      themeDetails.push(`${id}✗`);
    }
  }
  check('四套主题切换与 aria-pressed 同步', themesOk, themeDetails.join(' '));

  const beforeDensity = await state();
  await setRange('#density', 140);
  await sleep(800);
  const densityHigh = await waitState(`s.density >= 1.39`, '密度 140%');
  await sleep(600);
  const afterDensity = await state();
  check('粒子密度 100% → 140%', densityHigh.density >= 1.39 && afterDensity.particleCount > beforeDensity.particleCount, `${beforeDensity.particleCount} → ${afterDensity.particleCount}`);
  await setRange('#density', 100);
  await waitState(`s.density <= 1.01`, '密度恢复 100%');
  await sleep(500);

  await setRange('#twinkle', 30);
  await waitState(`Math.abs(s.twinkle - 0.3) < 0.03`, '闪烁 30%');
  check('闪烁强度滑杆', true, '65% → 30%');
  await setRange('#bloom', 80);
  await waitState(`Math.abs(s.bloom - 0.8) < 0.03`, '辉光 80%');
  check('辉光强度滑杆', true, '50% → 80%');
  await setRange('#rotate-speed', 60);
  await waitState(`Math.abs(s.rotateSpeed - 0.6) < 0.03`, '旋转速度 60%');
  check('旋转速度滑杆', true, '34% → 60%');

  const autoBefore = (await state()).autoRotate;
  await click('#auto-rotate');
  const autoOff = await waitState(`s.autoRotate === false`, '关闭自动旋转');
  check('自动旋转开关（关）', autoBefore === true && autoOff.autoRotate === false);
  await click('#auto-rotate');
  await waitState(`s.autoRotate === true`, '开启自动旋转');
  check('自动旋转开关（开）', true);
  await click('#snow');
  const snowOff = await waitState(`s.snow === false`, '关闭飘雪');
  check('飘雪开关（关）', snowOff.snow === false);
  await click('#snow');
  await waitState(`s.snow === true`, '开启飘雪');
  check('飘雪开关（开）', true);

  const dist0 = (await state()).cameraDistance;
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 500, deltaX: 0, deltaY: -520 });
  await sleep(600);
  const dist1 = (await state()).cameraDistance;
  check('滚轮缩放视角', dist1 < dist0 - 0.4, `${dist0?.toFixed?.(2)} → ${dist1?.toFixed?.(2)}`);
  await click('#reset-view');
  await sleep(1350);
  const dist2 = (await state()).cameraDistance;
  check('复位视角回到初始机位', Math.abs(dist2 - dist0) < 0.08, `${dist1?.toFixed?.(2)} → ${dist2?.toFixed?.(2)}`);

  // 恢复默认控件值，便于后面的自然开场测试
  await setRange('#twinkle', 65);
  await setRange('#bloom', 50);
  await setRange('#rotate-speed', 34);
  await click('#panel-close');
  await waitFor(`!document.body.classList.contains('is-panel-open')`, '面板关闭');
  await sleep(350);
  check('面板关闭', !(await evaluate(`document.body.classList.contains('is-panel-open')`)));

  // ── 4. 重播 → 自然播放到 finale ─────────────────────────────────────────
  await click('#replay-intro');
  await waitState(`s.introPlaying === true && s.introMode === 'playing'`, '重播进入 playing');
  await sleep(700);
  const replayUi = await evaluate(`(() => { const css = (sel) => { const el = document.querySelector(sel); if (!el) return 'missing'; const c = getComputedStyle(el); return c.visibility + '/' + c.display; }; return { title: css('.title'), skip: css('#skip-intro'), launcher: css('#panel-launcher'), replay: css('#replay-intro'), panelOpen: document.body.classList.contains('is-panel-open') }; })()`);
  check('重播后回到开场状态', replayUi.title.startsWith('hidden') && replayUi.skip.startsWith('visible') && replayUi.launcher.startsWith('hidden') && replayUi.replay.startsWith('hidden') && !replayUi.panelOpen, JSON.stringify(replayUi));
  const natural = await waitState(`s.introComplete === true && s.introMode === 'finale'`, '自然播放到 finale', 90000);
  check('自然播放完成 → finale', natural.introComplete && natural.introMode === 'finale', `introElapsed=${natural.introElapsed?.toFixed?.(2)}s`);
  await sleep(600);
  await waitBody('.title', true, '标题可见');
  const naturalUi = await evaluate(`(() => { const css = (sel) => { const el = document.querySelector(sel); if (!el) return 'missing'; const c = getComputedStyle(el); return c.visibility + '/' + c.display; }; return { title: css('.title'), skip: css('#skip-intro'), launcher: css('#panel-launcher'), replay: css('#replay-intro'), tree: !!document.querySelector('#scene-canvas') }; })()`);
  check('自然结束后标题/launcher/replay 可见、skip 隐藏', naturalUi.title.startsWith('visible') && naturalUi.launcher.startsWith('visible') && naturalUi.replay.startsWith('visible') && naturalUi.skip.startsWith('hidden'), JSON.stringify(naturalUi));

  // ── 5. 移动端 file:// ─────────────────────────────────────────────────────
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.navigate', { url: `${baseHref}?quality=low&adaptive=0&intro=0` });
  await waitFor(`(() => { const s = window.__XMAS__?.getState?.() ?? null; return s && s.ready && s.introComplete; })()`, '移动端 file:// finale', 90000);
  await waitLoaderHidden();
  await sleep(700);
  const mobileInfo = await evaluate(`(() => { const css = (sel) => { const el = document.querySelector(sel); if (!el) return 'missing'; const c = getComputedStyle(el); return c.visibility + '/' + c.display; }; return { title: css('.title'), launcher: css('#panel-launcher'), replay: css('#replay-intro'), skip: css('#skip-intro'), panelOpen: document.body.classList.contains('is-panel-open'), overflow: document.documentElement.scrollWidth - window.innerWidth, width: window.innerWidth }; })()`);
  check('移动端 finale 标题/按钮可见且无横向溢出', mobileInfo.title.startsWith('visible') && mobileInfo.launcher.startsWith('visible') && mobileInfo.replay.startsWith('visible') && mobileInfo.skip.startsWith('hidden') && !mobileInfo.panelOpen && mobileInfo.overflow <= 1, JSON.stringify(mobileInfo));
  await shot('mobile-finale.png');
  await click('#panel-launcher');
  await waitFor(`document.body.classList.contains('is-panel-open')`, '移动端抽屉打开');
  await sleep(500);
  const drawer = await evaluate(`(() => { const p = document.getElementById('panel'); const c = getComputedStyle(p); return { open: document.body.classList.contains('is-panel-open'), visible: c.visibility + '/' + c.display, overflow: document.documentElement.scrollWidth - window.innerWidth }; })()`);
  check('移动端 launcher 打开抽屉', drawer.open && drawer.visible.startsWith('visible') && drawer.overflow <= 1, JSON.stringify(drawer));
  await shot('mobile-drawer.png');
  await click('#panel-close');
  await waitFor(`!document.body.classList.contains('is-panel-open')`, '移动端抽屉关闭');
  check('移动端抽屉关闭', true);

  // ── 6. 无外链 / 无错误 ────────────────────────────────────────────────────
  const externalRequests = requestUrls.filter((u) => /^https?:\/\//i.test(u));
  const fileRequests = requestUrls.filter((u) => u.startsWith('file:'));
  check('全程无 http(s) 外部请求', externalRequests.length === 0, `http(s)=${externalRequests.length}，file=${fileRequests.length}`);
  check('单文件里无 importmap / 外部入口残留', !(await evaluate(`Boolean(document.querySelector('script[type="importmap"], script[src], link[rel="stylesheet"]'))`)));
  const errors = [...consoleErrors, ...pageErrors, ...logErrors];
  check('无 console.error / pageerror / log error', errors.length === 0, errors.slice(0, 3).join(' | '));

  console.log(`\n单文件离线版检查：${results.filter((r) => r.ok).length}/${results.length} 通过`);
  if (results.some((r) => !r.ok)) exitCode = 1;
} catch (error) {
  console.error('单文件离线版检查失败：', error.message);
  exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try {
    if (process.platform === 'win32' && chrome.pid) {
      spawn('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      chrome.kill('SIGKILL');
    }
  } catch { /* ignore */ }
  await sleep(500);
  try { await rm(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* ignore */ }
}
process.exit(exitCode);
