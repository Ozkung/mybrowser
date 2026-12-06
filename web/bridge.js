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

  // =====================================================================
  // ---- Auto Click: เลือก element / บันทึก / เล่นซ้ำ / สุ่มคลิก ----
  // =====================================================================

  function cssPath(el) {
    if (!(el instanceof Element)) return '';
    var esc = window.CSS && CSS.escape ? CSS.escape : function (s) { return s.replace(/[^\w-]/g, '\\$&'); };
    var unique = function (sel) { try { return document.querySelectorAll(sel).length === 1; } catch (e) { return false; } };
    if (el.id && unique('#' + esc(el.id))) return '#' + esc(el.id);
    var attrs = ['data-testid', 'data-test', 'data-cy', 'name', 'aria-label'];
    for (var i = 0; i < attrs.length; i++) {
      var v = el.getAttribute(attrs[i]);
      if (v) {
        var s = el.tagName.toLowerCase() + '[' + attrs[i] + '="' + v.replace(/"/g, '\\"') + '"]';
        if (unique(s)) return s;
      }
    }
    var parts = [];
    var node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      var part = node.tagName.toLowerCase();
      if (node.id && unique('#' + esc(node.id))) { parts.unshift('#' + esc(node.id)); break; }
      var parent = node.parentElement;
      if (parent) {
        var same = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === node.tagName; });
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      if (unique(parts.join(' > '))) break;
      node = parent;
    }
    return parts.join(' > ');
  }

  function describe(el) {
    var t = (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim().replace(/\s+/g, ' ');
    return t.length > 40 ? t.slice(0, 40) + '…' : t;
  }

  // กรอบไฮไลต์และวงกลมแสดงตำแหน่งคลิก (ไม่รับเมาส์)
  var hl = null;
  function highlight(el, color) {
    if (!hl) {
      hl = document.createElement('div');
      hl.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid;border-radius:3px;transition:all .08s;';
      document.documentElement.appendChild(hl);
    }
    if (!el) { hl.style.display = 'none'; return; }
    var r = el.getBoundingClientRect();
    hl.style.display = 'block';
    hl.style.borderColor = color || '#4f8cff';
    hl.style.background = (color || '#4f8cff') + '22';
    hl.style.left = r.left - 2 + 'px'; hl.style.top = r.top - 2 + 'px';
    hl.style.width = r.width + 4 + 'px'; hl.style.height = r.height + 4 + 'px';
  }
  function ripple(x, y) {
    var d = document.createElement('div');
    d.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;' +
      'background:rgba(255,80,80,.45);border:2px solid #ff5050;left:' + x + 'px;top:' + y + 'px;transition:transform .45s ease-out,opacity .45s ease-out;';
    document.documentElement.appendChild(d);
    requestAnimationFrame(function () { d.style.transform = 'scale(2.2)'; d.style.opacity = '0'; });
    setTimeout(function () { d.remove(); }, 500);
  }

  // ---- โหมดเลือก element ----
  var picking = false;
  function pickMove(e) { highlight(e.target, '#4f8cff'); }
  function pickClick(e) {
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    var el = e.target;
    stopPick();
    send({ type: 'picked', selector: cssPath(el), text: describe(el), tag: el.tagName.toLowerCase() });
  }
  function pickKey(e) { if (e.key === 'Escape') { stopPick(); send({ type: 'picked', cancelled: true }); } }
  function startPick() {
    if (picking) return;
    picking = true;
    document.addEventListener('mousemove', pickMove, true);
    document.addEventListener('click', pickClick, true);
    document.addEventListener('keydown', pickKey, true);
    document.documentElement.style.cursor = 'crosshair';
  }
  function stopPick() {
    if (!picking) return;
    picking = false;
    document.removeEventListener('mousemove', pickMove, true);
    document.removeEventListener('click', pickClick, true);
    document.removeEventListener('keydown', pickKey, true);
    document.documentElement.style.cursor = '';
    highlight(null);
  }

  // ---- โหมดบันทึก ----
  var recording = false, replaying = false;
  function recClick(e) {
    if (replaying || !e.isTrusted) return;
    var el = e.target;
    if (el.matches && el.matches('input[type=text],input[type=email],input[type=password],input[type=search],input[type=number],input:not([type]),textarea')) return; // การพิมพ์บันทึกแยก
    send({ type: 'recorded', step: { action: 'click', selector: cssPath(el), text: describe(el) } });
  }
  function recChange(e) {
    if (replaying || !e.isTrusted) return;
    var el = e.target;
    if (!('value' in el)) return;
    if (el.type === 'checkbox' || el.type === 'radio') return; // บันทึกเป็นการคลิกแล้ว
    send({ type: 'recorded', step: { action: 'type', selector: cssPath(el), value: el.value, text: describe(el) } });
  }
  function recKey(e) {
    if (replaying || !e.isTrusted || e.key !== 'Enter') return;
    var el = e.target;
    if (el.tagName === 'INPUT') {
      recChange(e);
      send({ type: 'recorded', step: { action: 'enter', selector: cssPath(el), text: describe(el) } });
    }
  }
  function setRecording(on) {
    if (on === recording) return;
    recording = on;
    var m = on ? 'addEventListener' : 'removeEventListener';
    document[m]('click', recClick, true);
    document[m]('input', recChange, true);
    document[m]('change', recChange, true);
    document[m]('keydown', recKey, true);
  }

  // ---- การกระทำแต่ละขั้น ----
  function visible(el) {
    var r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    var cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.pointerEvents !== 'none';
  }

  function waitFor(selector, timeout) {
    return new Promise(function (resolve, reject) {
      var t0 = Date.now();
      (function poll() {
        var el;
        try { el = document.querySelector(selector); } catch (e) { reject(new Error('selector ไม่ถูกต้อง: ' + selector)); return; }
        if (el && visible(el)) { resolve(el); return; }
        if (Date.now() - t0 > timeout) { reject(new Error(el ? 'element มองไม่เห็นหรือถูกซ่อน: ' + selector : 'ไม่พบ element: ' + selector)); return; }
        setTimeout(poll, 100);
      })();
    });
  }

  function realClick(el, x, y) {
    var r = el.getBoundingClientRect();
    if (x == null) { x = r.left + r.width / 2; y = r.top + r.height / 2; }
    var opts = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, buttons: 1 };
    highlight(el, '#ff5050');
    ripple(x, y);
    setTimeout(function () { highlight(null); }, 250);
    try { el.dispatchEvent(new PointerEvent('pointerdown', opts)); } catch (e) { /* old browser */ }
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    if (typeof el.focus === 'function') el.focus({ preventScroll: true });
    opts.buttons = 0;
    try { el.dispatchEvent(new PointerEvent('pointerup', opts)); } catch (e) { /* old browser */ }
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.click();
  }

  function setValue(el, value) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, 'value').set; // ให้ React/Vue รับรู้การเปลี่ยนค่า
    el.focus();
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  var CLICKABLE = 'a[href],button,input[type=button],input[type=submit],input[type=checkbox],input[type=radio],select,summary,label,[role=button],[role=tab],[role=link],[role=menuitem],[onclick],[tabindex]:not([tabindex="-1"])';
  function randomTarget(stayOnSite) {
    var list = Array.prototype.filter.call(document.querySelectorAll(CLICKABLE), function (el) {
      if (!visible(el) || el.disabled) return false;
      if (el.closest('[data-mybrowser-skip]')) return false;
      if (stayOnSite && el.tagName === 'A') {
        if (el.target === '_blank' || el.hasAttribute('download')) return false;
        try { if (new URL(el.href, location.href).origin !== location.origin) return false; } catch (e) { return false; }
        if (/^(mailto|tel|javascript):/i.test(el.getAttribute('href') || '')) return false;
      }
      return true;
    });
    return list.length ? list[Math.floor(Math.random() * list.length)] : null;
  }

  function doStep(step) {
    replaying = true;
    var finish = function (res) { replaying = false; return res; };
    var p;
    if (step.action === 'random') {
      var el = randomTarget(step.stayOnSite);
      if (!el) return Promise.resolve(finish({ ok: false, error: 'ไม่พบสิ่งที่คลิกได้ในหน้านี้' }));
      el.scrollIntoView({ block: 'center', inline: 'center' });
      realClick(el);
      return Promise.resolve(finish({ ok: true, info: el.tagName.toLowerCase() + (describe(el) ? ' "' + describe(el) + '"' : '') }));
    }
    if (step.action === 'point') {
      var t = document.elementFromPoint(step.x, step.y);
      if (!t) return Promise.resolve(finish({ ok: false, error: 'ไม่มี element ที่ตำแหน่ง ' + step.x + ',' + step.y }));
      realClick(t, step.x, step.y);
      return Promise.resolve(finish({ ok: true }));
    }
    p = waitFor(step.selector, step.timeout || 5000).then(function (el) {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      if (step.action === 'click') realClick(el);
      else if (step.action === 'type') { highlight(el, '#3ecf8e'); setValue(el, step.value || ''); setTimeout(function () { highlight(null); }, 250); }
      else if (step.action === 'enter') {
        var o = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
        var notCancelled = el.dispatchEvent(new KeyboardEvent('keydown', o));
        el.dispatchEvent(new KeyboardEvent('keypress', o));
        el.dispatchEvent(new KeyboardEvent('keyup', o));
        if (notCancelled && el.form) { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); }
      } else throw new Error('ไม่รู้จักคำสั่ง ' + step.action);
      return { ok: true };
    });
    return p.then(finish, function (err) { return finish({ ok: false, error: err.message }); });
  }

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || !d.__mybrowserCmd || e.source !== window.parent) return;
    if (allowedOrigin !== '*' && e.origin !== allowedOrigin) return;
    if (d.cmd === 'pick-start') startPick();
    else if (d.cmd === 'pick-stop') stopPick();
    else if (d.cmd === 'record') setRecording(!!d.on);
    else if (d.cmd === 'step') {
      doStep(d.step).then(function (res) { res.type = 'step-done'; res.id = d.id; send(res); });
    }
  });
  window.addEventListener('pagehide', function () { send({ type: 'unload' }); });

  // ---- แจ้งว่าโหลดเสร็จ + เวลาโหลด ----
  function ready() {
    var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    send({ type: 'ready', title: document.title, loadMs: nav ? Math.round(nav.loadEventEnd || nav.domContentLoadedEventEnd) : null });
  }
  if (document.readyState === 'complete') setTimeout(ready, 0);
  else window.addEventListener('load', function () { setTimeout(ready, 0); });
})();
