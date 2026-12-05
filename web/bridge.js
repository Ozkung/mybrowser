/*
 * MyBrowser Bridge
 * ใส่สคริปต์นี้ในเว็บที่กำลังพัฒนา เพื่อส่ง console / error / network ไปแสดงใน MyBrowser
 * และให้ MyBrowser สั่งรันคำสั่ง JavaScript ในหน้าเว็บได้
 *
 *   <script src="http://localhost:8080/bridge.js"></script>
 *
 * ใช้เฉพาะตอนพัฒนา/ทดสอบเท่านั้น ห้ามใส่ใน production
 * จำกัด origin ของ MyBrowser ได้ด้วย data-origin="http://localhost:8080"
 */
(function () {
  if (window.__myBrowserBridge) return;
  window.__myBrowserBridge = true;
  if (window.parent === window) return; // ไม่ได้ถูกเปิดใน MyBrowser

  var script = document.currentScript;
  var allowedOrigin = (script && script.getAttribute('data-origin')) || '*';

  function serialize(v, depth) {
    depth = depth || 0;
    try {
      if (v === undefined) return 'undefined';
      if (v === null) return 'null';
      if (typeof v === 'function') return 'ƒ ' + (v.name || 'anonymous') + '()';
      if (typeof v === 'symbol' || typeof v === 'bigint') return String(v);
      if (v instanceof Error) {
        var head = v.name + ': ' + v.message;
        if (!v.stack) return head;
        return v.stack.indexOf(head) === 0 ? v.stack : head + '\n' + v.stack;
      }
      if (typeof Element !== 'undefined' && v instanceof Element) {
        return '<' + v.tagName.toLowerCase() + (v.id ? '#' + v.id : '') +
          (v.className && typeof v.className === 'string' ? '.' + v.className.trim().split(/\s+/).join('.') : '') + '>';
      }
      if (typeof v === 'object') {
        if (depth > 2) return Array.isArray(v) ? '[…]' : '{…}';
        var seen = [];
        return JSON.stringify(v, function (k, val) {
          if (typeof val === 'object' && val !== null) {
            if (seen.indexOf(val) >= 0) return '[Circular]';
            seen.push(val);
          }
          if (typeof val === 'function') return 'ƒ ' + (val.name || 'anonymous') + '()';
          if (typeof val === 'bigint') return val.toString() + 'n';
          if (val === undefined) return 'undefined';
          return val;
        }, 2);
      }
      return String(v);
    } catch (e) {
      return '[unserializable]';
    }
  }

  function send(msg) {
    msg.__mybrowser = true;
    msg.time = Date.now();
    msg.href = location.href;
    try { window.parent.postMessage(msg, allowedOrigin); } catch (e) { /* ignore */ }
  }

  // ---- console ----
  ['log', 'info', 'warn', 'error', 'debug'].forEach(function (level) {
    var orig = console[level];
    console[level] = function () {
      var args = Array.prototype.slice.call(arguments);
      send({ type: 'console', level: level, text: args.map(function (a) { return typeof a === 'string' ? a : serialize(a); }).join(' ') });
      return orig.apply(console, arguments);
    };
  });

  // ---- errors ----
  window.addEventListener('error', function (e) {
    if (e.target && e.target !== window && (e.target.src || e.target.href)) {
      send({ type: 'console', level: 'error', text: 'โหลด resource ไม่สำเร็จ: ' + (e.target.src || e.target.href) });
      return;
    }
    send({ type: 'console', level: 'error', text: 'Uncaught ' + (e.error ? serialize(e.error) : e.message) + (e.filename ? '\n    at ' + e.filename + ':' + e.lineno + ':' + e.colno : '') });
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    send({ type: 'console', level: 'error', text: 'Unhandled Promise rejection: ' + serialize(e.reason) });
  });

  // ---- network: fetch ----
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      var start = performance.now();
      var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      var url = typeof input === 'string' ? input : (input && input.url) || String(input);
      return origFetch.apply(this, arguments).then(function (res) {
        send({ type: 'network', method: method, url: res.url || url, status: res.status, ms: Math.round(performance.now() - start), via: 'fetch' });
        return res;
      }, function (err) {
        send({ type: 'network', method: method, url: url, status: 0, error: String(err), ms: Math.round(performance.now() - start), via: 'fetch' });
        throw err;
      });
    };
  }

  // ---- network: XMLHttpRequest ----
  var XHR = window.XMLHttpRequest;
  if (XHR) {
    var open = XHR.prototype.open, sendX = XHR.prototype.send;
    XHR.prototype.open = function (method, url) {
      this.__mb = { method: String(method).toUpperCase(), url: String(url) };
      return open.apply(this, arguments);
    };
    XHR.prototype.send = function () {
      var xhr = this, info = xhr.__mb || {}, start = performance.now();
      xhr.addEventListener('loadend', function () {
        send({ type: 'network', method: info.method, url: xhr.responseURL || info.url, status: xhr.status, ms: Math.round(performance.now() - start), via: 'xhr' });
      });
      return sendX.apply(this, arguments);
    };
  }

  // ---- รับคำสั่งจาก MyBrowser ----
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || !d.__mybrowserCmd || e.source !== window.parent) return;
    if (allowedOrigin !== '*' && e.origin !== allowedOrigin) return;
    if (d.cmd === 'eval') {
      try {
        var result = (0, eval)(d.code);
        Promise.resolve(result).then(function (r) {
          send({ type: 'eval-result', id: d.id, ok: true, text: serialize(r) });
        }, function (err) {
          send({ type: 'eval-result', id: d.id, ok: false, text: serialize(err) });
        });
      } catch (err) {
        send({ type: 'eval-result', id: d.id, ok: false, text: serialize(err) });
      }
    } else if (d.cmd === 'reload') {
      location.reload();
    } else if (d.cmd === 'back') {
      history.back();
    } else if (d.cmd === 'forward') {
      history.forward();
    }
  });

  // ---- ลิงก์ไปเว็บอื่น (เมื่อเปิดผ่าน proxy) → ให้ MyBrowser เปิดผ่าน proxy ต่อ ----
  if (script && script.getAttribute('data-proxy')) {
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var a = e.target && e.target.closest && e.target.closest('a[href]');
      if (!a || a.hasAttribute('download')) return;
      var u;
      try { u = new URL(a.href, location.href); } catch (err) { return; }
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.origin !== location.origin) {
        e.preventDefault();
        send({ type: 'navigate', url: u.href });
      }
    }, false);
  }

  // ---- แจ้ง URL ใหม่เมื่อเว็บแบบ SPA เปลี่ยนหน้า ----
  function locChanged() { send({ type: 'location', title: document.title }); }
  ['pushState', 'replaceState'].forEach(function (fn) {
    var orig = history[fn];
    history[fn] = function () { var r = orig.apply(this, arguments); locChanged(); return r; };
  });
  window.addEventListener('popstate', locChanged);
  window.addEventListener('hashchange', locChanged);

  // ---- แจ้งว่าโหลดเสร็จ + เวลาโหลด ----
  function ready() {
    var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    send({ type: 'ready', title: document.title, loadMs: nav ? Math.round(nav.loadEventEnd || nav.domContentLoadedEventEnd) : null });
  }
  if (document.readyState === 'complete') setTimeout(ready, 0);
  else window.addEventListener('load', function () { setTimeout(ready, 0); });
})();
