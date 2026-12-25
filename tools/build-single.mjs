#!/usr/bin/env node
/**
 * 生成可双击打开的单文件离线版：starlight-christmas-tree.html
 * ---------------------------------------------------------------------------
 * 源文件仍是 index.html + src/** + styles/main.css + vendor/three/**；
 * 本脚本用 esbuild 把 ES Module 打包成一个 IIFE，内联进 HTML，并内联 CSS。
 * 生成物不依赖 importmap / 本地服务器 / 网络，直接用 file:// 打开即可。
 *
 * 用法（只需重新生成单文件版时）：
 *   npm install          # 安装 esbuild（仅开发依赖；运行网页不需要）
 *   npm run build:single
 */
import { build } from 'esbuild';
import { readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const threeRoot = path.join(root, 'vendor', 'three');
const addonsRoot = path.join(threeRoot, 'addons');
const outputFile = path.join(root, 'starlight-christmas-tree.html');

/** 把代码里通过 importmap 指向的 three / three/addons/ 解析到本地 vendor 文件。 */
const threeImportMapPlugin = {
  name: 'three-importmap',
  setup(buildApi) {
    buildApi.onResolve({ filter: /^three$/ }, () => ({
      path: path.join(threeRoot, 'three.module.js'),
    }));
    buildApi.onResolve({ filter: /^three\/addons\// }, (args) => ({
      path: path.join(addonsRoot, args.path.slice('three/addons/'.length)),
    }));
  },
};

function mustReplaceOnce(source, search, replacement, label) {
  const at = source.indexOf(search);
  if (at === -1) throw new Error(`构建失败：index.html 中未找到 ${label}（${search.slice(0, 60)}…）`);
  return source.slice(0, at) + replacement + source.slice(at + search.length);
}

function escapeInlineScript(js) {
  // 内联脚本里不能出现 </script；用 <\/script 等价替换（字符串/正则场景仍成立）。
  return js.replace(/<\/script/gi, '<\\/script');
}

function escapeInlineStyle(css) {
  return css.replace(/<\/style/gi, '<\\/style');
}

const [indexHtml, css, bundleResult] = await Promise.all([
  readFile(path.join(root, 'index.html'), 'utf8'),
  readFile(path.join(root, 'styles', 'main.css'), 'utf8'),
  build({
    entryPoints: [path.join(root, 'src', 'main.js')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    legalComments: 'inline',
    charset: 'utf8',
    plugins: [threeImportMapPlugin],
    logLevel: 'warning',
  }),
]);

const js = bundleResult.outputFiles[0].text;
if (!js || js.length < 100_000) {
  throw new Error(`构建失败：打包后的脚本异常小（${js ? js.length : 0} bytes），请检查 esbuild 输出。`);
}

let html = indexHtml;

// 1) 用内联 <style> 替换外部 CSS。
const styleTag = `<style>\n${escapeInlineStyle(css)}\n  </style>`;
html = mustReplaceOnce(
  html,
  '  <link rel="stylesheet" href="./styles/main.css" />',
  styleTag,
  '外部样式表链接'
);

// 2) 移除 importmap（单文件已不需要模块解析）。
const importmapPattern = /[ \t]*<script type="importmap">[\s\S]*?<\/script>\r?\n?/;
if (!importmapPattern.test(html)) throw new Error('构建失败：index.html 中未找到 importmap 脚本。');
html = html.replace(importmapPattern, '');

// 3) 移除原“模块加载失败”兜底脚本（单文件没有 importmap / module 网络加载；
//    WebGL / 运行期错误仍由 main.js + ControlPanel 的 failLoading 处理）。
const watchdogMarkerIndex = html.indexOf('启动失败兜底');
if (watchdogMarkerIndex === -1) throw new Error('构建失败：index.html 中未找到启动兜底脚本。');
const watchdogStart = html.lastIndexOf('<!--', watchdogMarkerIndex);
if (watchdogStart === -1) throw new Error('构建失败：启动兜底脚本缺少开始注释。');
const watchdogEndTag = '</script>';
const watchdogEnd = html.indexOf(watchdogEndTag, watchdogStart);
if (watchdogEnd === -1) throw new Error('构建失败：启动兜底脚本不是完整的 <script> 块。');
html = `${html.slice(0, watchdogStart)}<!-- 单文件离线版：不再需要 importmap / ES Module 网络加载，原启动兜底脚本已合并为内置错误提示。 -->${html.slice(watchdogEnd + watchdogEndTag.length)}`;

// 4) 用打包好的 IIFE 替换 <script type="module" src="./src/main.js">。
const bundleTag = `<!-- ═══ 单文件离线版：app 打包产物（源码见 src/**；重新生成请运行 npm run build:single） ═══ -->\n  <script>\n${escapeInlineScript(js)}\n  </script>`;
html = mustReplaceOnce(
  html,
  '<script type="module" src="./src/main.js"></script>',
  bundleTag,
  '入口 module script'
);

// 5) 顶部加构建说明与 Three.js 许可信息。
const banner = `<!--
  星光粒子圣诞树 · 单文件离线版（由 tools/build-single.mjs 生成；修改请改源文件后重新构建）
  · 直接双击本文件即可运行：所有 JavaScript / CSS / Three.js r170 均已内联，不需要本地服务器、不发起网络请求。
  · 源文件：index.html + src/** + styles/main.css + vendor/three/**；Three.js r170 © 2010-2024 Three.js Authors（MIT）。
  · 仓库：https://github.com/cyzhou09/starlight-christmas-tree
-->`;
if (!html.startsWith('<!DOCTYPE html>')) throw new Error('构建失败：index.html 缺少 <!DOCTYPE html>。');
html = html.replace('<!DOCTYPE html>', `<!DOCTYPE html>\n${banner}`);

// 6) 生成物保护：确认没有残留的外部入口/样式引用。
for (const forbidden of ['./src/main.js', './styles/main.css', 'type="importmap"', 'src="data:text/javascript']) {
  if (html.includes(forbidden)) throw new Error(`构建失败：单文件里仍出现 ${forbidden}`);
}

await writeFile(outputFile, html, 'utf8');
const info = await stat(outputFile);
const kb = (info.size / 1024).toFixed(1);
console.log(`已生成 ${path.relative(root, outputFile)}（${kb} KB；JS ${(js.length / 1024).toFixed(1)} KB，CSS ${(css.length / 1024).toFixed(1)} KB）`);
console.log('可直接双击打开，或使用 file:// 协议访问；无需 importmap / 本地服务器 / 网络。');
