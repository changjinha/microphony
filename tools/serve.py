#!/usr/bin/env python3
"""
Microphony — tools/serve.py
Development server: the project folder as static files, with caching off so an edited module is always reloaded.

    python3 tools/serve.py          # http://127.0.0.1:8137
    python3 tools/serve.py 9000     # another port

개발 서버: 프로젝트 폴더를 정적 파일로 제공. 고친 모듈이 항상 다시 읽히도록 캐시를 끔.
"""

import functools
import http.server
import os
import socketserver
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript'}

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_POST(self):  # the self-check page reports here; nothing to do in the dev server / 자기 점검 페이지의 보고를 받기만 함
        self.rfile.read(int(self.headers.get('Content-Length') or 0))
        self.send_response(204)
        self.end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get('PORT', 8137))
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(('127.0.0.1', port), functools.partial(Handler, directory=ROOT)) as srv:
        srv.daemon_threads = True
        print(f'Microphony: http://127.0.0.1:{port}/   (self-check: http://127.0.0.1:{port}/?selfcheck)')
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
