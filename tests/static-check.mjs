#!/usr/bin/env node
/**
 * 星光粒子圣诞树 · 静态完整性检查（零依赖）
 * ---------------------------------------------------------------------------
 *   node tests/static-check.mjs            # 人类可读摘要，并写入 qa/static-report.json
 *   node tests/static-check.mjs --json     # 仅向 stdout 输出 JSON（供 browser-qa.mjs 合并）
 *   node tests/static-check.mjs --out qa/static-report.json
 *
 * 检查内容：
 *   1. 关键文件是否存在（index.html / src/main.js / styles / vendor / README …）
 *   2. index.html：标题、viewport、importmap、canvas、loader、本地资源引用
 *   3. ES Module 导入图：相对路径、importmap 裸模块（three / three/addons/）全部可解析
 *   4. 外链扫描：index.html / styles / src 中排除注释后不得出现 http(s)://、协议相对 //、
 *      file:// 依赖（SVG 命名空间等纯标识符白名单除外）
 *   5. 契约稳定 DOM ID 在源码中是否有出处（运行时由 browser-qa 最终确认）
 *   6. README 启动命令、package.json 脚本、vendor/three addons 完整性
 *
 * 退出码：存在 blocking 失败（P0/P1）时为 1，否则为 0。
 */
import { existsSync } from 'node:fs';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(`--${name}`);
const argValue = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--') ? argv[index + 1] : fallback;
};
const JSON_MODE = hasFlag('json');
const NO_WRITE = hasFlag('no-write');
const OUT_PATH = resolve(ROOT, argValue('out', 'qa/static-report.json'));

const REQUIRED_DOM_IDS = [
  'density', 'auto-rotate', 'rotate-speed', 'twinkle', 'bloom', 'snow',
  'themes', 'reset-view', 'panel', 'panel-launcher', 'panel-close', 'loader', 'scene-canvas',
  'skip-intro', 'replay-intro',
];
const OPTIONAL_DOM_IDS = ['density-value', 'density-count', 'rotate-speed-value', 'twinkle-value', 'bloom-value', 'quality-badge'];
const VALUE_IDS = ['density-value', 'density-count', 'rotate-speed-value', 'twinkle-value', 'bloom-value'];
const STRUCTURAL_EXTRAS = [
  'src/scene/TreeSystem.js', 'src/scene/Atmosphere.js', 'src/scene/Star.js', 'src/scene/Sky.js', 'src/scene/Ground.js',
  'src/scene/IntroLights.js', 'src/scene/IntroEffects.js', 'src/scene/ParticleGreeting.js',
  'src/ui/ControlPanel.js', 'src/core/SceneApp.js', 'src/core/Quality.js', 'src/core/ThemeAnimator.js',
];
const VENDOR_ADDONS = [
  'controls/OrbitControls.js', 'postprocessing/EffectComposer.js', 'postprocessing/RenderPass.js',
  'postprocessing/UnrealBloomPass.js', 'postprocessing/OutputPass.js',
];
const URL_WHITELIST = [
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xlink',
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/XML/1998/namespace',
];

const checks = [];
const observations = [];
const externalUrls = [];
const missingImports = [];
const missingAssets = [];

function add(id, name, ok, detail = '', { severity = 'P1', blocking } = {}) {
  const entry = {
    id, name, ok: Boolean(ok), severity,
    blocking: blocking ?? severity !== 'P2',
    detail: typeof detail === 'string' ? detail : JSON.stringify(detail),
  };
  checks.push(entry);
  if (!JSON_MODE) {
    console.log(`${entry.ok ? '✓' : '✗'} [${entry.severity}] ${name}${entry.detail ? ` — ${entry.detail}` : ''}`);
  }
  return entry;
}
function observe(text) {
  observations.push(text);
  if (!JSON_MODE && hasFlag('verbose')) console.log(`· ${text}`);
}
const rel = (file) => relative(ROOT, file).split(sep).join('/');
const lines = (text) => text.split(/\r?\n/);

/* ── 注释剥离：保留换行以维持行号 ───────────────────────────────────────── */
function blank(text) {
  return text.replace(/[^\n]/g, ' ');
}
function stripHtmlComments(text) {
  return text.replace(/<!--[\s\S]*?-->/g, (m) => blank(m));
}
function stripCssComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => blank(m));
}
/** 轻量 JS 词法扫描：保留字符串/模板内容，去掉行注释与块注释（保留换行）。 */
function stripJsComments(source) {
  let out = '';
  let state = 'code';
  let quote = '';
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') { state = 'line'; out += '  '; i += 1; continue; }
      if (ch === '/' && next === '*') { state = 'block'; out += '  '; i += 1; continue; }
      if (ch === "'" || ch === '"') { state = 'string'; quote = ch; out += ch; continue; }
      if (ch === '`') { state = 'template'; out += ch; continue; }
      out += ch;
    } else if (state === 'line') {
      if (ch === '\n') { state = 'code'; out += '\n'; } else { out += ' '; }
    } else if (state === 'block') {
      if (ch === '*' && next === '/') { state = 'code'; out += '  '; i += 1; }
      else if (ch === '\n') out += '\n';
      else out += ' ';
    } else if (state === 'string') {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) { out += source[i + 1]; i += 1; continue; }
      if (ch === quote) state = 'code';
    } else if (state === 'template') {
      // 模板字符串里通常是 GLSL；其 // 与 /* */ 注释同样要剔除（否则 shader 注释里的参考链接会误报外链）。
      if (ch === '\\' && i + 1 < source.length) { out += ch + source[i + 1]; i += 1; continue; }
      if (ch === '`') { out += ch; state = 'code'; continue; }
      if (ch === '/' && next === '/') { state = 'templateLine'; out += '  '; i += 1; continue; }
      if (ch === '/' && next === '*') { state = 'templateBlock'; out += '  '; i += 1; continue; }
      out += ch;
    } else if (state === 'templateLine') {
      if (ch === '\n') { state = 'template'; out += '\n'; } else { out += ' '; }
    } else if (state === 'templateBlock') {
      if (ch === '*' && next === '/') { state = 'template'; out += '  '; i += 1; }
      else if (ch === '\n') out += '\n';
      else out += ' ';
    }
  }
  return out;
}

/* ── 文件系统辅助 ─────────────────────────────────────────────────────── */
async function readText(file) {
  try { return await readFile(file, 'utf8'); } catch { return null; }
}
async function walk(dir, extensions, skipDirNames = new Set(['vendor', 'node_modules', 'qa', 'tests', '.git'])) {
  const out = [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirNames.has(entry.name)) continue;
      out.push(...await walk(full, extensions, skipDirNames));
    } else if (extensions.has(extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

/* ── 1. 关键文件 ─────────────────────────────────────────────────────── */
const REQUIRED_FILES = [
  { path: 'index.html', severity: 'P0', label: '页面入口' },
  { path: 'styles/main.css', severity: 'P1', label: '主样式' },
  { path: 'src/main.js', severity: 'P0', label: '总装脚本' },
  { path: 'src/config.js', severity: 'P1', label: '全局配置' },
  { path: 'src/themes.js', severity: 'P1', label: '主题配置' },
  { path: 'vendor/three/three.module.js', severity: 'P1', label: '本地 three.js' },
  { path: 'serve.mjs', severity: 'P1', label: 'Node 静态服务器' },
  { path: 'serve.py', severity: 'P1', label: 'Python 静态服务器（Windows 友好 MIME）' },
  { path: 'package.json', severity: 'P1', label: '包描述' },
  { path: 'start.bat', severity: 'P2', label: 'Windows 一键启动' },
  { path: 'THIRD_PARTY_NOTICES.md', severity: 'P2', label: '第三方许可声明' },
  { path: 'tests/browser-qa.mjs', severity: 'P2', label: 'QA harness' },
];
for (const item of REQUIRED_FILES) {
  const full = join(ROOT, item.path);
  add(`file:${item.path}`, `文件存在：${item.path}（${item.label}）`, existsSync(full), existsSync(full) ? '' : '缺失', { severity: item.severity });
}
const readmePath = join(ROOT, 'README.md');
const readme = await readText(readmePath);
add('file:README.md', '文件存在：README.md', readme !== null, readme === null ? '缺失（交付文档）' : '', { severity: 'P2' });

/* vendor addons（契约要求 UnrealBloom + OutputPass） */
const addonsDir = join(ROOT, 'vendor/three/addons');
const missingAddons = VENDOR_ADDONS.filter((item) => !existsSync(join(addonsDir, item)));
add('vendor-addons', 'vendor/three/addons 关键后处理/控制模块完整', missingAddons.length === 0,
  missingAddons.length ? `缺失：${missingAddons.join(', ')}` : VENDOR_ADDONS.join(', '), { severity: 'P1' });

/* 结构模块（约定路径，可能由 Lead 调整；缺失作为提示） */
const missingExtras = STRUCTURAL_EXTRAS.filter((item) => !existsSync(join(ROOT, item)));
if (missingExtras.length) observe(`约定结构文件未找到（可能由其他文件承担）：${missingExtras.join(', ')}`);
add('structure-modules', '契约目录中的主要模块文件齐全', missingExtras.length === 0,
  missingExtras.length ? `未找到：${missingExtras.join(', ')}` : '', { severity: 'P2' });

/* 开场 QA 接口（第二期）：__XMAS__ 暴露 seek/resume 等确定性接口 */
const mainSource = await readText(join(ROOT, 'src/main.js'));
if (mainSource !== null) {
  const api = ['getState', 'replayIntro', 'skipIntro', 'seekIntro', 'resumeIntro'];
  const missingApi = api.filter((name) => !new RegExp(`\\b${name}\\b`).test(mainSource));
  add('intro-qa-api', 'src/main.js：__XMAS__ 暴露 getState/replayIntro/skipIntro/seekIntro/resumeIntro',
    missingApi.length === 0, missingApi.length ? `未找到：${missingApi.join(', ')}` : api.join(', '), { severity: 'P1' });
  add('intro-qa-api-attached', 'src/main.js：window.__XMAS__ 挂载 API（QA 可读取状态与 seek）',
    /window\.__XMAS__\s*=\s*\{/.test(mainSource), '', { severity: 'P1' });
} else {
  add('intro-qa-api', 'src/main.js：开场 QA 接口', false, '无法读取 src/main.js', { severity: 'P1' });
}

/* ── 2. index.html ───────────────────────────────────────────────────── */
const htmlRaw = await readText(join(ROOT, 'index.html'));
let html = '';
let htmlStripped = '';
let imports = {};
if (htmlRaw === null) {
  add('index-html', 'index.html 可读取', false, 'index.html 缺失，跳过页面结构检查', { severity: 'P0' });
} else {
  html = htmlRaw;
  htmlStripped = stripHtmlComments(htmlRaw);
  add('index-html', 'index.html 可读取', true, `${htmlRaw.length} 字符`);

  const titleMatch = htmlStripped.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
  add('html-title', 'index.html：<title> 含「星光粒子圣诞树」', titleText.includes('星光粒子圣诞树'), titleText ? `title="${titleText}"` : '未找到 <title>');

  add('html-viewport', 'index.html：viewport meta 含 width=device-width',
    /<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*width\s*=\s*device-width/i.test(htmlStripped),
    '检查移动端自适应前置条件');

  add('html-canvas', 'index.html：含 <canvas id="scene-canvas">',
    /<canvas\b[^>]*\bid\s*=\s*["']scene-canvas["']/i.test(htmlStripped), '');
  add('html-loader', 'index.html：含 #loader 加载遮罩', /\bid\s*=\s*["']loader["']/.test(htmlStripped), '', { severity: 'P2' });
  add('html-main-script', 'index.html：含 <script type="module" src="./src/main.js">',
    /<script\b[^>]*type\s*=\s*["']module["'][^>]*src\s*=\s*["'][^"']*src\/main\.js["']/i.test(htmlStripped)
    || /<script\b[^>]*src\s*=\s*["'][^"']*src\/main\.js["'][^>]*type\s*=\s*["']module["']/i.test(htmlStripped),
    '');

  /* importmap */
  const importMapMatch = htmlStripped.match(/<script\b[^>]*type\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  let importMap = null;
  let importMapError = '';
  if (importMapMatch) {
    try { importMap = JSON.parse(importMapMatch[1]); } catch (error) { importMapError = String(error.message || error); }
  }
  add('importmap-present', 'index.html：importmap 存在且为合法 JSON', Boolean(importMap), importMap ? '' : (importMapError || '未找到 <script type="importmap">'));
  imports = importMap?.imports || {};
  const threeTarget = imports.three || '';
  const addonsTarget = imports['three/addons/'] || '';
  add('importmap-three', 'importmap："three" 指向本地 vendor/three',
    /^\.\/vendor\/three\//.test(threeTarget) && existsSync(resolve(ROOT, threeTarget)),
    `three → ${threeTarget || '(未映射)'}${threeTarget && !existsSync(resolve(ROOT, threeTarget)) ? '（文件不存在）' : ''}`);
  add('importmap-addons', 'importmap："three/addons/" 指向本地 vendor/three/addons/',
    /^\.\/vendor\/three\/addons\/?$/.test(addonsTarget) && existsSync(resolve(ROOT, addonsTarget)),
    `three/addons/ → ${addonsTarget || '(未映射)'}`);
  if (importMapMatch) {
    const importMapIndex = htmlStripped.indexOf(importMapMatch[0]);
    const moduleIndex = htmlStripped.search(/<script\b[^>]*type\s*=\s*["']module["']/i);
    add('importmap-order', 'importmap 位于 module 脚本之前（浏览器要求）',
      moduleIndex < 0 || importMapIndex < moduleIndex, `importmap@${importMapIndex}, module@${moduleIndex}`);
  }

  /* 本地资源引用存在性 */
  const attrRegex = /<(script|link|img|source|video|audio|iframe|embed|object|use|image)\b[^>]*?\b(src|href|xlink:href|poster)\s*=\s*["']([^"']+)["']/gi;
  let attrMatch;
  const localRefs = [];
  while ((attrMatch = attrRegex.exec(htmlStripped))) {
    const [, tag, attr, rawRef] = attrMatch;
    const ref = rawRef.trim();
    if (!ref || ref.startsWith('#') || /^(data|blob|mailto|tel|javascript):/i.test(ref)) continue;
    if (/^(https?:)?\/\//i.test(ref) || /^file:/i.test(ref)) continue; // 由外链检查处理
    const value = resolve(ROOT, ref.replace(/^\.\//, '').split(/[?#]/)[0]);
    const exists = existsSync(value);
    localRefs.push({ tag, attr, ref, exists });
    if (!exists) missingAssets.push({ file: 'index.html', ref, tag, attr });
  }
  add('index-local-assets', 'index.html 引用的本地资源均存在',
    missingAssets.length === 0,
    missingAssets.length ? missingAssets.map((m) => `${m.ref}（<${m.tag}>）`).join(', ') : localRefs.map((r) => r.ref).join(', ') || '无外部资源引用');

  add('html-lang', 'index.html：<html lang="zh-CN">（可访问性）', /<html\b[^>]*\blang\s*=\s*["']zh/i.test(htmlStripped), '', { severity: 'P2' });
}

/* ── 3. 收集样式与脚本 ────────────────────────────────────────────────── */
const styleFiles = await walk(join(ROOT, 'styles'), new Set(['.css']));
const jsFiles = await walk(join(ROOT, 'src'), new Set(['.js', '.mjs']));
observe(`样式文件 ${styleFiles.length} 个，脚本文件 ${jsFiles.length} 个`);

/* ── 4. 外链扫描（注释已剔除） ────────────────────────────────────────── */
function scanExternal(file, rawText, kind) {
  let text;
  if (kind === 'html') text = stripHtmlComments(rawText);
  else if (kind === 'css') text = stripCssComments(rawText);
  else text = stripJsComments(rawText);
  const found = [];
  const allLines = lines(text);
  const urlRegex = /\b(?:https?|wss?):\/\/[^\s"'`<>)\]},;]+/gi;
  let match;
  while ((match = urlRegex.exec(text))) {
    let url = match[0].replace(/[.)]+$/, '');
    if (URL_WHITELIST.some((item) => url.startsWith(item))) continue;
    const line = text.slice(0, match.index).split('\n').length;
    found.push({ file: rel(file), line, url, context: (allLines[line - 1] || '').trim().slice(0, 180), kind: 'absolute' });
  }
  // 协议相对引用：只对明确的资源上下文报警，避免误伤注释/正则
  if (kind === 'html') {
    const re = /\b(?:src|href|poster)\s*=\s*["']\/\/[^"']+["']/gi;
    while ((match = re.exec(text))) {
      const line = text.slice(0, match.index).split('\n').length;
      found.push({ file: rel(file), line, url: match[0], context: (allLines[line - 1] || '').trim().slice(0, 180), kind: 'protocol-relative' });
    }
  } else if (kind === 'css') {
    const re = /url\(\s*["']?\/\/[^)"']+/gi;
    while ((match = re.exec(text))) {
      const line = text.slice(0, match.index).split('\n').length;
      found.push({ file: rel(file), line, url: match[0], context: (allLines[line - 1] || '').trim().slice(0, 180), kind: 'protocol-relative' });
    }
    const imp = /@import\s+(?:url\()?\s*["']\/\/[^"']+/gi;
    while ((match = imp.exec(text))) {
      const line = text.slice(0, match.index).split('\n').length;
      found.push({ file: rel(file), line, url: match[0], context: (allLines[line - 1] || '').trim().slice(0, 180), kind: 'protocol-relative' });
    }
  } else {
    const re = /["'`]\/\/[a-z0-9][^"'`\s]*/gi;
    while ((match = re.exec(text))) {
      const line = text.slice(0, match.index).split('\n').length;
      found.push({ file: rel(file), line, url: match[0].slice(1), context: (allLines[line - 1] || '').trim().slice(0, 180), kind: 'protocol-relative' });
    }
  }
  // file:// 依赖
  const fileRe = /\bfile:\/\/[^\s"'`<>)]*/gi;
  while ((match = fileRe.exec(text))) {
    const line = text.slice(0, match.index).split('\n').length;
    found.push({ file: rel(file), line, url: match[0], context: (allLines[line - 1] || '').trim().slice(0, 180), kind: 'file-url' });
  }
  return found;
}

if (htmlRaw !== null) externalUrls.push(...scanExternal(join(ROOT, 'index.html'), htmlRaw, 'html'));
for (const file of styleFiles) {
  const text = await readText(file);
  if (text) externalUrls.push(...scanExternal(file, text, 'css'));
}
for (const file of jsFiles) {
  const text = await readText(file);
  if (text) externalUrls.push(...scanExternal(file, text, 'js'));
}
const httpExternals = externalUrls.filter((e) => e.kind !== 'file-url');
const fileUrls = externalUrls.filter((e) => e.kind === 'file-url');
add('no-external-urls', 'index/styles/src 无 http(s)/协议相对外链（注释已排除）',
  httpExternals.length === 0,
  httpExternals.length
    ? httpExternals.slice(0, 12).map((e) => `${e.file}:${e.line} ${e.url}`).join(' | ')
    : '未发现外链',
  { severity: httpExternals.length ? 'P1' : 'P1' });
add('no-file-urls', 'index/styles/src 无 file:// 依赖', fileUrls.length === 0,
  fileUrls.length ? fileUrls.slice(0, 8).map((e) => `${e.file}:${e.line} ${e.url}`).join(' | ') : '未发现 file://', { severity: 'P1' });

/* ── 5. 模块导入图 ───────────────────────────────────────────────────── */
function resolveSpecifier(spec, importer, importMapImports) {
  if (spec.startsWith('data:') || spec.startsWith('blob:')) return { skip: true };
  if (/^(https?:|wss?:|file:)/i.test(spec)) return { external: true, spec };
  if (spec.startsWith('.') || spec.startsWith('/')) {
    const base = spec.startsWith('/') ? ROOT : dirname(importer);
    const target = resolve(base, spec.split(/[?#]/)[0]);
    return { target };
  }
  // 裸模块：按 importmap 映射（最长前缀优先）
  const keys = Object.keys(importMapImports || {}).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    const prefixValue = importMapImports[key];
    if (spec === key) return { target: resolve(ROOT, prefixValue.replace(/^\.\//, '')) };
    if (key.endsWith('/') && spec.startsWith(key)) {
      return { target: resolve(ROOT, prefixValue.replace(/^\.\//, ''), spec.slice(key.length)) };
    }
  }
  return { unmapped: true, spec };
}

const importSpecs = [];
const importRegex = /(?:^|[^\w$.])(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
for (const file of jsFiles) {
  const raw = await readText(file);
  if (!raw || file.endsWith('tests/browser-qa.mjs')) continue;
  const text = stripJsComments(raw);
  let match;
  // 重新创建正则，避免 lastIndex 状态干扰
  const re = new RegExp(importRegex.source, 'g');
  while ((match = re.exec(text))) {
    const spec = match[1] || match[2];
    if (!spec) continue;
    const line = text.slice(0, match.index).split('\n').length;
    const resolved = resolveSpecifier(spec, file, imports);
    if (resolved.skip) continue;
    if (resolved.external) {
      missingImports.push({ file: rel(file), line, spec, reason: 'external' });
      continue;
    }
    if (resolved.unmapped) {
      missingImports.push({ file: rel(file), line, spec, reason: 'unmapped bare specifier' });
      continue;
    }
    if (!existsSync(resolved.target)) {
      missingImports.push({ file: rel(file), line, spec, reason: `not found → ${rel(resolved.target)}` });
      continue;
    }
    importSpecs.push({ file: rel(file), spec, target: rel(resolved.target) });
  }
}
add('module-imports', 'ES Module 导入全部可解析（相对路径 / importmap / vendor）',
  missingImports.length === 0,
  missingImports.length
    ? missingImports.slice(0, 15).map((m) => `${m.file}:${m.line} '${m.spec}' (${m.reason})`).join(' | ')
    : `${importSpecs.length} 条导入全部解析成功`);

/* CSS @import / url() 本地引用 */
const cssProblems = [];
let cssRefCount = 0;
for (const file of styleFiles) {
  const raw = await readText(file);
  if (!raw) continue;
  const text = stripCssComments(raw);
  const re = /url\(\s*(['"]?)([^)'"]+)\1\s*\)|@import\s+(?:url\()?\s*['"]([^'"]+)['"]/gi;
  let match;
  while ((match = re.exec(text))) {
    const ref = (match[2] || match[3] || '').trim();
    if (!ref || ref.startsWith('#') || /^(data|blob):/i.test(ref) || /^(https?:)?\/\//i.test(ref)) continue;
    cssRefCount += 1;
    const target = resolve(dirname(file), ref.split(/[?#]/)[0]);
    if (!existsSync(target)) {
      const line = text.slice(0, match.index).split('\n').length;
      cssProblems.push({ file: rel(file), line, ref });
    }
  }
}
add('css-assets', 'styles 中的本地 url()/@import 引用均存在', cssProblems.length === 0,
  cssProblems.length ? cssProblems.map((p) => `${p.file}:${p.line} ${p.ref}`).join(' | ') : `${cssRefCount} 条本地引用`);

/* ── 6. 稳定 DOM ID 的源码出处（运行时确认） ─────────────────────────── */
const htmlIds = new Set();
if (htmlRaw !== null) {
  const idRe = /\bid\s*=\s*["']([^"']+)["']/g;
  let m;
  while ((m = idRe.exec(htmlStripped))) htmlIds.add(m[1]);
}
const srcAll = [...(htmlRaw ? [htmlRaw] : []), ...(await Promise.all(jsFiles.map((f) => readText(f)))).filter(Boolean)].join('\n');
const missingIds = [];
const idSources = {};
for (const id of [...REQUIRED_DOM_IDS, ...OPTIONAL_DOM_IDS]) {
  const inHtml = htmlIds.has(id);
  const inSrc = new RegExp(`(^|[^A-Za-z0-9_-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_-]|$)`).test(srcAll);
  if (inHtml) idSources[id] = 'html';
  else if (inSrc) idSources[id] = 'js';
  else if (REQUIRED_DOM_IDS.includes(id)) missingIds.push(id);
}
add('required-dom-ids-source', '契约稳定 DOM ID 在 HTML/JS 中均有出处（最终以运行时为准）',
  missingIds.length === 0,
  missingIds.length ? `未找到：${missingIds.join(', ')}` : `html: ${Object.entries(idSources).filter(([, v]) => v === 'html').map(([k]) => k).join(', ')}；js: ${Object.entries(idSources).filter(([, v]) => v === 'js').map(([k]) => k).join(', ')}`,
  { severity: 'P1' });
const valueIdsMissing = VALUE_IDS.filter((id) => !idSources[id]);
add('value-ids-source', '数值文本 ID（density-value 等）在源码中有出处', valueIdsMissing.length === 0,
  valueIdsMissing.length ? `未找到：${valueIdsMissing.join(', ')}` : '全部找到', { severity: 'P2' });

const htmlStructural = [
  ['canvas', /\bid\s*=\s*["']scene-canvas["']/.test(htmlStripped)],
  ['loader', /\bid\s*=\s*["']loader["']/.test(htmlStripped)],
  ['panel', /\bid\s*=\s*["']panel["']/.test(htmlStripped)],
];
const notInHtml = htmlStructural.filter(([, ok]) => !ok).map(([name]) => name);
add('html-structural-ids', 'canvas / loader / panel 直接写在 index.html 中（契约 4.1）',
  notInHtml.length === 0,
  notInHtml.length ? `未直接出现在 index.html：${notInHtml.join(', ')}（可能由 JS 动态创建，运行时验证）` : '均存在', { severity: 'P2' });

/* ── 7. README / package.json ─────────────────────────────────────────── */
if (readme !== null) {
  const pyServe = /python3?\s+serve\.py|\bpy\s+serve\.py/i.test(readme);
  const nodeServe = /node\s+serve\.mjs|npm\s+start/i.test(readme);
  const pyHttp = /python3?\s+-m\s+http\.server/i.test(readme);
  const startCmd = pyServe || nodeServe || pyHttp;
  add('readme-start', 'README 含可执行的启动命令（serve.py / serve.mjs / python -m http.server）',
    startCmd, startCmd
      ? `serve.py 文档=${pyServe ? '有' : '无'}；serve.mjs/npm start 文档=${nodeServe ? '有' : '无'}；python -m http.server 文档=${pyHttp ? '有' : '无'}`
      : '未找到启动命令', { severity: 'P2' });
  add('readme-python-serve', 'README 记录推荐的 Python 启动方式 `serve.py`（Windows MIME 友好）',
    pyServe, pyServe ? '已记录' : '未记录 python3 serve.py / python serve.py', { severity: 'P2' });
  add('readme-node-serve', 'README 记录 `node serve.mjs` / `npm start` 启动方式',
    nodeServe, nodeServe ? '已记录' : '未记录 node serve.mjs', { severity: 'P2' });
  const qaCmd = /browser-qa\.mjs|npm\s+run\s+qa/i.test(readme);
  add('readme-qa', 'README 提及 QA 运行方式（可选）', qaCmd, qaCmd ? '' : '未提及 tests/browser-qa.mjs', { severity: 'P2' });
} else {
  add('readme-start', 'README 含可执行的启动命令', false, 'README.md 缺失', { severity: 'P2' });
  add('readme-python-serve', 'README 记录推荐的 Python 启动方式 `serve.py`', false, 'README.md 缺失', { severity: 'P2' });
  add('readme-node-serve', 'README 记录 `node serve.mjs` / `npm start` 启动方式', false, 'README.md 缺失', { severity: 'P2' });
}
/* serve.py：明确 .js/.mjs 的 JavaScript MIME（Windows 上 python -m http.server 会把 .js 当 text/plain） */
const servePyRaw = await readText(join(ROOT, 'serve.py'));
if (servePyRaw !== null) {
  const jsMime = /text\/javascript/.test(servePyRaw);
  const handlesMjs = /\.mjs/.test(servePyRaw);
  add('serve-py-mime', 'serve.py 为 .js/.mjs 显式返回 text/javascript（避免 Windows MIME 问题）',
    jsMime && handlesMjs, `text/javascript=${jsMime ? '有' : '无'}；.mjs=${handlesMjs ? '有' : '无'}`, { severity: 'P1' });
  const startBat = await readText(join(ROOT, 'start.bat'));
  if (startBat !== null) {
    // 去掉 rem / :: 注释行再判断（注释里可能解释为什么不用 python -m http.server）。
    const startCode = startBat.split(/\r?\n/).filter((line) => !/^\s*(rem\b|::)/i.test(line)).join('\n');
    add('start-bat-fallback', 'start.bat 在无 Node 时回退到 serve.py（而非有 MIME 问题的 http.server）',
      /serve\.py/i.test(startCode) && !/-m\s+http\.server/i.test(startCode), /serve\.py/i.test(startCode) ? '已回退 serve.py' : '未提及 serve.py', { severity: 'P2' });
  }
} else {
  add('serve-py-mime', 'serve.py 为 .js/.mjs 显式返回 text/javascript', false, 'serve.py 缺失', { severity: 'P1' });
}
const pkgRaw = await readText(join(ROOT, 'package.json'));
if (pkgRaw) {
  let pkg = null;
  try { pkg = JSON.parse(pkgRaw); } catch { /* handled below */ }
  add('package-json', 'package.json 合法且含 start / qa 脚本', Boolean(pkg?.['scripts']?.start) && Boolean(pkg?.['scripts']?.qa),
    pkg ? `scripts: ${Object.keys(pkg.scripts || {}).join(', ') || '(空)'}` : 'JSON 解析失败', { severity: 'P1' });
}

/* ── 汇总 ─────────────────────────────────────────────────────────────── */
const blockingFailures = checks.filter((c) => !c.ok && c.blocking);
const failed = checks.filter((c) => !c.ok);
const bySeverity = { P0: 0, P1: 0, P2: 0 };
for (const item of failed) bySeverity[item.severity] = (bySeverity[item.severity] || 0) + 1;

const report = {
  kind: 'static-check',
  generatedAt: new Date().toISOString(),
  root: ROOT,
  ok: blockingFailures.length === 0,
  summary: {
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    blockingFailures: blockingFailures.map((c) => c.id),
    bySeverity,
  },
  checks,
  observations,
  externalUrls,
  missingImports,
  missingAssets,
  idSources,
  domIds: {
    required: REQUIRED_DOM_IDS,
    optional: OPTIONAL_DOM_IDS,
    found: idSources,
    missing: missingIds,
    valueIdsMissing,
  },
  files: { styles: styleFiles.map(rel), scripts: jsFiles.map(rel) },
};

if (!NO_WRITE) {
  await mkdir(dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

if (JSON_MODE) {
  process.stdout.write(`${JSON.stringify(report)}\n`);
} else {
  console.log(`\n── 静态检查：${report.summary.passed}/${report.summary.total} 通过，阻塞失败 ${blockingFailures.length}（P0 ${bySeverity.P0} / P1 ${bySeverity.P1} / P2 ${bySeverity.P2}）──`);
  if (blockingFailures.length) console.log(`阻塞项：${blockingFailures.map((c) => `${c.id}[${c.severity}]`).join(', ')}`);
  console.log(`报告：${rel(OUT_PATH)}`);
}
process.exit(report.ok ? 0 : 1);
