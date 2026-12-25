#!/usr/bin/env node
/**
 * 零依赖静态服务器（可选）
 * ---------------------------------------------------------------------------
 * 默认必须能静态 HTTP 运行，所以 python3 -m http.server 8000 或任何静态服务器
 * 都可以；这个脚本只是让 Windows 用户/QA 更省心：自动处理 MIME、无缓存、默认
 * 打开 http://127.0.0.1:8000。
 *
 *   node serve.mjs                 # 8000 端口
 *   node serve.mjs --port 8080     # 自定义端口
 *   node serve.mjs --open          # 启动后自动打开默认浏览器
 *   PORT=8080 node serve.mjs
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));

const argv = process.argv.slice(2);
function arg(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
}
const has = (name) => argv.includes(`--${name}`);

const port = Number(arg('port', process.env.PORT || 8000));
const host = arg('host', '127.0.0.1');
const shouldOpen = has('open');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2',
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = resolve(join(ROOT, pathname));
    if (file !== ROOT && !file.startsWith(ROOT + sep)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('403 Forbidden');
      return;
    }
    const info = await stat(file).catch(() => null);
    if (!info || !info.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('404 Not Found');
      return;
    }
    const body = await readFile(file);
    res.writeHead(200, {
      'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': body.length,
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    });
    res.end(body);
  } catch (error) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(`500 ${error.message}`);
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\n端口 ${port} 已被占用。换一个端口试试：node serve.mjs --port ${port + 1}\n`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  const address = `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/`;
  console.log(`\n  ✦ 星光粒子圣诞树 · Starlight Christmas Tree`);
  console.log(`  本地预览：${address}`);
  console.log(`  静态目录：${ROOT}`);
  console.log('  按 Ctrl+C 停止服务。\n');
  if (shouldOpen) {
    const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const args = process.platform === 'win32' ? ['/c', 'start', '', address] : [address];
    try {
      spawn(command, args, { stdio: 'ignore', detached: true }).unref();
    } catch { /* 打开失败不影响服务 */ }
  }
});
