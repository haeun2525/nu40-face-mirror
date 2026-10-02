#!/usr/bin/env python3
"""
캐시를 꺼둔 정적 서버
==================

  python3 serve.py          → http://localhost:8000

왜 그냥 `python3 -m http.server` 를 쓰지 않나?
---------------------------------------------
기본 서버는 브라우저에게 "이 파일 얼마나 오래 재사용해도 된다"는 안내를 안 보낸다.
그러면 크롬이 알아서 정한다. 그 기준이 '파일이 마지막으로 바뀐 지 얼마나 됐나'라서,
**오래 안 고친 파일일수록 더 오래 캐시된다.**

그래서 characters.js 처럼 방금 고친 파일은 바로 반영되는데,
serial.js 처럼 한동안 안 건드린 파일은 새로고침해도 옛날 것이 그대로 쓰인다.
"분명히 고쳤는데 반영이 안 되는" 상황이 여기서 나온다.

이 서버는 매 응답마다 "저장하지 마라(no-store)"를 붙여서 그 문제를 없앤다.
새로고침하면 항상 방금 고친 파일이 뜬다.
"""
import http.server
import socketserver

PORT = 8000


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def log_message(self, fmt, *args):
        pass          # 요청 로그는 안 찍는다 (촬영 중에 터미널이 지저분해진다)


if __name__ == '__main__':
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(('127.0.0.1', PORT), NoCacheHandler) as httpd:
        print(f'Open http://localhost:{PORT} in Chrome  (Ctrl+C to stop)')
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print('\nServer stopped')
