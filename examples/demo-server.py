"""เว็บตัวอย่างสำหรับลอง MyBrowser: python3 examples/demo-server.py  แล้วเปิด localhost:3000 ใน MyBrowser"""
import http.server, json

PAGE = """<!doctype html><html><head><meta charset="utf-8"><title>Demo App</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui;margin:0;padding:16px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px}
.card{background:#eef3ff;border-radius:10px;padding:16px}button{padding:8px 14px}</style></head>
<body><h1>Demo App</h1><p id="w"></p>
<button onclick="console.log('คลิกแล้ว', {time: Date.now()})">console.log</button>
<button onclick="console.warn('คำเตือน!')">console.warn</button>
<button onclick="null.boom()">โยน Error</button>
<button onclick="fetch('/api/data').then(r=>r.json()).then(d=>console.log('ข้อมูล', d))">fetch /api/data</button>
<button onclick="fetch('/api/missing')">fetch 404</button>
<a href="/about">ไปหน้า About</a>
<p><button id="inc" onclick="document.getElementById('n').textContent=++window.n">+1</button> นับ: <b id="n">0</b>
&nbsp; <input id="name" placeholder="ชื่อ"> <button id="greet" onclick="document.getElementById('hi').textContent='สวัสดี '+document.getElementById('name').value">ทักทาย</button> <b id="hi"></b></p>
<div class="grid" style="margin-top:16px"><div class="card">1</div><div class="card">2</div><div class="card">3</div><div class="card">4</div></div>
<script>
function size(){document.getElementById('w').textContent='ขนาดจอ: '+innerWidth+' × '+innerHeight}
size();addEventListener('resize',size);window.n=0;
console.log('Demo App โหลดแล้ว', navigator.userAgent);
console.info('info message');
</script></body></html>"""

class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/api/data':
            body, ctype, code = json.dumps({'ok': True, 'items': [1, 2, 3]}).encode(), 'application/json', 200
        elif self.path in ('/', '/about'):
            html = PAGE if self.path == '/' else '<!doctype html><title>About</title><h1>About</h1><a href="/">กลับ</a><script>console.log("about page")</script>'
            body, ctype, code = html.encode(), 'text/html; charset=utf-8', 200
        else:
            body, ctype, code = b'not found', 'text/plain', 404
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('X-Frame-Options', 'DENY')  # ปกติจะฝังใน iframe ไม่ได้
        self.send_header('Content-Security-Policy', "frame-ancestors 'none'")
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

print('Demo app: http://localhost:3000')
http.server.ThreadingHTTPServer(('127.0.0.1', 3000), H).serve_forever()
