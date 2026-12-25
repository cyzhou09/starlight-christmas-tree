#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
星光粒子圣诞树 · Python 零依赖静态服务器（推荐）
---------------------------------------------------------------------------
为什么不用 `python -m http.server`？
    部分 Windows 机器（注册表把 .js 关联成 text/plain）上，Python 自带的
    http.server 会用 text/plain 返回 .js/.mjs，浏览器会拒绝加载 ES Module：
        Failed to load module script: Expected a JavaScript-or-Wasm module
        script but the server responded with a MIME type of "text/plain".
    这个脚本强制把 .js/.mjs 以 text/javascript 返回，因此在 Windows / macOS /
    Linux 上都能直接运行；零第三方依赖，只用 Python 标准库，Python 3.8+。

用法：
    cd christmas-particle-tree
    python serve.py                 # http://127.0.0.1:8000/
    python3 serve.py --port 8080    # 自定义端口
    python serve.py --open          # 启动后自动打开浏览器
    python serve.py --host 0.0.0.0  # 局域网共享（谨慎）

    # 也支持位置参数：python serve.py 8080
"""

import argparse
import http.server
import os
import sys
import threading
import time
import webbrowser
from functools import partial

ROOT = os.path.dirname(os.path.abspath(__file__))

# 明确的 MIME 映射：文本类带 charset，避免中文乱码；JS 必须是 JavaScript MIME。
EXTRA_MIME = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".woff2": "font/woff2",
    ".wasm": "application/wasm",
}


class Handler(http.server.SimpleHTTPRequestHandler):
    """静态文件处理器：强制正确 MIME，禁用缓存，便于开发与验收。"""

    extensions_map = {
        **getattr(http.server.SimpleHTTPRequestHandler, "extensions_map", {}),
        **EXTRA_MIME,
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def log_message(self, fmt, *args):
        # 输出简洁日志，方便一眼看到 404/500。
        sys.stderr.write("[serve.py] %s - %s\n" % (self.address_string(), fmt % args))


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def open_browser(url, delay=0.6):
    def run():
        time.sleep(delay)
        try:
            webbrowser.open(url)
        except Exception:
            pass
    threading.Thread(target=run, daemon=True).start()


def main():
    parser = argparse.ArgumentParser(
        description="星光粒子圣诞树 · 本地静态服务器（Python 标准库，零依赖）"
    )
    parser.add_argument("positional_port", nargs="?", type=int, help="端口（等价于 --port）")
    parser.add_argument("--port", "-p", type=int, default=int(os.environ.get("PORT", "8000")),
                        help="端口，默认 8000（也可用环境变量 PORT）")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址，默认 127.0.0.1")
    parser.add_argument("--open", action="store_true", help="启动后自动打开默认浏览器")
    args = parser.parse_args()
    port = args.positional_port if args.positional_port is not None else args.port

    if not (1 <= port <= 65535):
        parser.error("端口必须在 1-65535 之间")

    handler = partial(Handler, directory=ROOT)
    try:
        server = Server((args.host, port), handler)
    except OSError as error:
        print("\n  无法监听 %s:%d：%s" % (args.host, port, error), file=sys.stderr)
        print("  端口可能已被占用，换一个试试：python serve.py --port %d\n" % (port + 1), file=sys.stderr)
        return 1

    host_for_url = "localhost" if args.host in ("127.0.0.1", "0.0.0.0", "::") else args.host
    url = "http://%s:%d/" % (host_for_url, port)

    # 说明：Windows 的 GBK 控制台无法编码 "✦" 等装饰字符，这里只用 ASCII 装饰符，
    # 保证在 cmd / PowerShell / Git Bash 下都不会因 UnicodeEncodeError 启动失败。
    print("")
    print("  * 星光粒子圣诞树 * Starlight Christmas Tree")
    print("  本地预览：%s" % url)
    print("  静态目录：%s" % ROOT)
    if args.host == "0.0.0.0":
        print("  注意：当前监听 0.0.0.0，同一局域网内的设备可访问本机 IP:%d" % port)
    print("  按 Ctrl+C 停止服务。\n")

    if args.open:
        open_browser(url)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  已停止。圣诞快乐 *")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
