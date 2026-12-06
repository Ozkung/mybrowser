import { DEVICES, MULTI_SET, byId } from './devices.js';
import * as autoclick from './autoclick.js';

const $ = (id) => document.getElementById(id);
const els = {
  url: $('url'), urlForm: $('urlForm'), history: $('history'), lock: $('lock'),
  proxy: $('proxy'), device: $('device'), w: $('w'), h: $('h'), zoom: $('zoom'), multi: $('multi'),
  stage: $('stage'), empty: $('empty'), status: $('status'), errBadge: $('errBadge'),
  devtools: $('devtools'), consoleList: $('consoleList'), netList: $('netList'), netCount: $('netCount'),
  filter: $('filter'), levels: $('levels'), preserve: $('preserve'),
  evalForm: $('evalForm'), evalInput: $('evalInput'),
};

// ---------------- state ----------------
const saved = JSON.parse(localStorage.getItem('mybrowser.state') || '{}');
const state = {
  deviceId: 'responsive', w: 1280, h: 800, rotated: false, zoom: 'fit', multi: false,
  proxy: true, devtools: false, dtHeight: 280, preserve: false,
  ...saved,
};
const save = () => localStorage.setItem('mybrowser.state', JSON.stringify(state));

let currentUrl = '';
let currentSrc = '';
let frames = [];          // { dev, el, screen, iframe, bar, bridge }
let targets = {};         // { 'http://127.0.0.1:54321': 'https://example.com' }
let desktop = false;      // true เมื่อเปิดในแอพ desktop
let errorCount = 0;
let evalSeq = 0;
const pendingEval = new Map();
const evalHistory = JSON.parse(localStorage.getItem('mybrowser.evalHistory') || '[]');
let evalPos = evalHistory.length;
let urlHistory = JSON.parse(localStorage.getItem('mybrowser.history') || '[]');

// ---------------- URL helpers ----------------
function normalize(input) {
  let s = (input || '').trim();
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^localhost:\d+/i.test(s)) return s;
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(s) || /^[^./]+(:\d+)?(\/|$)/.test(s)) {
    return 'http://' + s;
  }
  return 'https://' + s;
}

async function refreshTargets() {
  try { targets = await (await fetch('/api/targets')).json(); } catch { /* ignore */ }
}

/** แปลง URL ของ proxy (http://127.0.0.1:PORT) กลับเป็น URL จริง */
function realUrl(href) {
  try {
    const u = new URL(href);
    if (targets[u.origin]) return targets[u.origin] + u.pathname + u.search + u.hash;
    if (u.hostname === '127.0.0.1' && u.port !== location.port) refreshTargets();
fetch('/api/info').then((r) => r.json()).then((info) => {
  desktop = !!info.desktop;
  document.body.classList.toggle('desktop', desktop);
  $('btnInspector').classList.toggle('hidden', !desktop);
  $('btnOpen').classList.toggle('hidden', desktop); // ในแอพ desktop ไม่มีแท็บใหม่ให้เปิด
}).catch(() => {});
    return href;
  } catch { return href; }
}

function addHistory(url) {
  urlHistory = [url, ...urlHistory.filter((u) => u !== url)].slice(0, 50);
  localStorage.setItem('mybrowser.history', JSON.stringify(urlHistory));
  renderHistory();
}
// รายการประวัติ URL ใต้ช่อง URL (ทำเองแทน <datalist> เพราะบน WebKit มันกินปุ่ม Enter)
let suggestIndex = -1;
function renderHistory() {
  const q = els.url.value.trim().toLowerCase();
  const items = urlHistory.filter((u) => !q || u.toLowerCase().includes(q)).slice(0, 8);
  els.history.innerHTML = '';
  suggestIndex = -1;
  for (const u of items) {
    const li = document.createElement('li');
    li.textContent = u;
    li.addEventListener('mousedown', (e) => { e.preventDefault(); hideHistory(); load(u); els.url.blur(); });
    els.history.appendChild(li);
  }
  els.history.classList.toggle('hidden', !items.length || document.activeElement !== els.url);
}
function hideHistory() { els.history.classList.add('hidden'); suggestIndex = -1; }
function moveSuggest(d) {
  const items = [...els.history.children];
  if (!items.length || els.history.classList.contains('hidden')) return false;
  suggestIndex = (suggestIndex + d + items.length + 1) % (items.length + 1) - 1;
  items.forEach((li, i) => li.classList.toggle('active', i === suggestIndex));
  return true;
}

// ---------------- loading ----------------
async function load(input) {
  const url = normalize(input);
  if (!url) return;
  currentUrl = url;
  els.url.value = url;
  addHistory(url);
  if (!els.preserve.checked) clearLogs();
  logLine('nav', `กำลังเปิด ${url}${state.proxy ? '  (ผ่าน proxy)' : ''}`);
  history.replaceState(null, '', '?url=' + encodeURIComponent(url));

  let src = url;
  if (state.proxy) {
    try {
      const r = await fetch('/api/target?url=' + encodeURIComponent(url));
      if (!r.ok) throw new Error(await r.text());
      const j = await r.json();
      src = j.proxied;
      await refreshTargets();
fetch('/api/info').then((r) => r.json()).then((info) => {
  desktop = !!info.desktop;
  document.body.classList.toggle('desktop', desktop);
  $('btnInspector').classList.toggle('hidden', !desktop);
  $('btnOpen').classList.toggle('hidden', desktop); // ในแอพ desktop ไม่มีแท็บใหม่ให้เปิด
}).catch(() => {});
    } catch (e) {
      logLine('error', 'เปิดผ่าน proxy ไม่ได้: ' + e.message + '\n(เซิร์ฟเวอร์ MyBrowser ยังทำงานอยู่หรือไม่?)');
      return;
    }
  }
  currentSrc = src;
  els.empty.classList.add('hidden');
  if (!frames.length) renderFrames();
  frames.forEach((f) => setSrc(f, src));
  updateLock();
  setStatus('กำลังโหลด…');
}

function setSrc(f, src) {
  autoclick.onFrameLoading(f);
  f.bridge = false;
  f.bar.className = 'loading';
  void f.bar.offsetWidth;
  f.bar.className = 'loading on';
  f.iframe.src = src;
}

function updateLock() {
  els.lock.className = 'lock ' + (currentUrl ? (state.proxy ? 'proxy' : 'direct') : '');
  els.lock.title = state.proxy
    ? 'เปิดผ่าน proxy ของ MyBrowser (ดักจับ console/network อัตโนมัติ)'
    : 'เปิดตรง (ต้องใส่ bridge.js ในเว็บเองเพื่อดู console)';
}

function reload() {
  if (!currentSrc) return;
  if (!els.preserve.checked) clearLogs();
  logLine('nav', 'โหลดใหม่');
  for (const f of frames) {
    if (f.bridge) sendCmd(f, { cmd: 'reload' });
    else setSrc(f, currentSrc);
  }
}

function sendCmd(f, msg) {
  try { f.iframe.contentWindow.postMessage({ __mybrowserCmd: true, ...msg }, '*'); } catch { /* ignore */ }
}

// ---------------- devices / layout ----------------
function fillDevices() {
  for (const d of DEVICES) {
    const o = document.createElement('option');
    o.value = d.id;
    o.textContent = d.id === 'responsive' ? d.name : `${d.name}  (${d.w}×${d.h})`;
    els.device.appendChild(o);
  }
}

function currentDevices() {
  const rot = (d) => (state.rotated ? { ...d, w: d.h, h: d.w } : d);
  if (state.multi) return MULTI_SET.map(byId).map(rot);
  const d = byId(state.deviceId);
  return [{ ...d, w: state.w, h: state.h }];
}

function renderFrames() {
  frames.forEach((f) => f.el.remove());
  frames = [];
  if (!currentSrc) return;
  frames = currentDevices().map((dev) => {
    const el = document.createElement('div');
    el.className = 'device ' + dev.type;
    const label = document.createElement('div');
    label.className = 'label';
    const screen = document.createElement('div');
    screen.className = 'screen';
    const bar = document.createElement('div');
    bar.className = 'loading';
    const iframe = document.createElement('iframe');
    iframe.setAttribute('allow', 'clipboard-read; clipboard-write; geolocation; camera; microphone; fullscreen');
    const f = { dev, el, label, screen, iframe, bar, bridge: false };
    iframe.addEventListener('load', () => {
      bar.className = 'loading done';
      if (!f.bridge && f === frames[0]) setStatus('โหลดเสร็จ');
    });
    screen.append(bar, iframe);
    el.append(label, screen);
    els.stage.appendChild(el);
    if (currentSrc) setSrc(f, currentSrc);
    return f;
  });
  layout();
}

function layout() {
  if (!frames.length) return;
  const cs = getComputedStyle(els.stage);
  const aw = els.stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 4;
  const ah = els.stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 26;
  let scale;
  if (state.zoom === 'fit') {
    // ระยะห่างระหว่างจอและกรอบไม่ถูกย่อตาม scale จึงหักออกก่อน
    const sumW = frames.reduce((a, f) => a + f.dev.w, 0);
    const fixedW = 24 * (frames.length - 1) + 14 * frames.length;
    const maxH = Math.max(...frames.map((f) => f.dev.h));
    scale = Math.min(1, (aw - fixedW) / sumW, (ah - 14) / maxH);
    scale = Math.max(scale, 0.1);
  } else {
    scale = parseFloat(state.zoom);
  }
  for (const f of frames) {
    const { w, h, name } = f.dev;
    f.iframe.style.width = w + 'px';
    f.iframe.style.height = h + 'px';
    f.iframe.style.transform = `scale(${scale})`;
    f.screen.style.width = Math.round(w * scale) + 'px';
    f.screen.style.height = Math.round(h * scale) + 'px';
    f.label.innerHTML = `<b></b> · ${w}×${h} · ${Math.round(scale * 100)}%`;
    f.label.querySelector('b').textContent = name;
  }
}

function syncControls() {
  els.device.value = state.deviceId;
  els.w.value = state.w;
  els.h.value = state.h;
  els.zoom.value = state.zoom;
  els.multi.checked = state.multi;
  els.proxy.checked = state.proxy;
  els.preserve.checked = state.preserve;
  els.device.disabled = els.w.disabled = els.h.disabled = state.multi;
  els.devtools.classList.toggle('hidden', !state.devtools);
  els.devtools.style.height = state.dtHeight + 'px';
}

function selectDevice(id) {
  const d = byId(id);
  state.deviceId = id;
  if (d.id !== 'responsive') {
    state.w = state.rotated ? d.h : d.w;
    state.h = state.rotated ? d.w : d.h;
  }
  save(); syncControls(); renderFrames();
}

// ---------------- console / network ----------------
function time(ts) {
  const d = ts ? new Date(ts) : new Date();
  return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

function frameName(f) {
  return state.multi && f ? f.dev.name : '';
}

function logLine(level, text, f, ts) {
  const row = document.createElement('div');
  row.className = 'msg ' + level;
  row.dataset.level = level;
  const t = document.createElement('span'); t.className = 't'; t.textContent = time(ts);
  row.appendChild(t);
  const name = frameName(f);
  if (name) { const s = document.createElement('span'); s.className = 'src'; s.textContent = '[' + name + ']'; row.appendChild(s); }
  const b = document.createElement('span'); b.className = 'body'; b.textContent = text;
  row.appendChild(b);
  applyFilter(row);
  const list = els.consoleList;
  const stick = list.scrollTop + list.clientHeight >= list.scrollHeight - 20;
  list.appendChild(row);
  while (list.childElementCount > 3000) list.firstChild.remove();
  if (stick) list.scrollTop = list.scrollHeight;
  if (level === 'error' || (level === 'result' && row.classList.contains('fail'))) bumpErrors();
  return row;
}

function bumpErrors() {
  errorCount++;
  els.errBadge.textContent = errorCount;
  els.errBadge.classList.remove('hidden');
}

const fmtSize = (n) => (n == null ? '' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' kB' : (n / 1048576).toFixed(1) + ' MB');
function shortType(ct = '', url = '') {
  ct = ct.toLowerCase();
  if (ct.includes('html')) return 'document';
  if (ct.includes('javascript') || ct.includes('ecmascript')) return 'script';
  if (ct.includes('css')) return 'stylesheet';
  if (ct.includes('json')) return 'json';
  if (ct.startsWith('image/')) return 'image';
  if (ct.includes('font') || /\.(woff2?|ttf|otf)$/.test(url)) return 'font';
  if (ct.startsWith('video/') || ct.startsWith('audio/')) return 'media';
  return ct.split(';')[0] || '-';
}

function addNet(ev) {
  const tr = document.createElement('tr');
  const url = ev.url;
  const failed = !ev.status;
  if (failed || ev.status >= 400) tr.className = 'bad';
  else if (ev.status >= 300) tr.className = 'redir';
  const cells = [
    failed ? 'failed' : ev.status, ev.method, url, ev.via ? ev.via : shortType(ev.ctype, url), fmtSize(ev.size), ev.ms + ' ms',
  ];
  cells.forEach((c, i) => {
    const td = document.createElement('td');
    td.textContent = c;
    if (i === 2) { td.className = 'u'; td.title = url + (ev.error ? '\n' + ev.error : ''); }
    if (i >= 4) td.className = 'num';
    tr.appendChild(td);
  });
  tr.dataset.text = (url + ' ' + ev.method + ' ' + ev.status).toLowerCase();
  if (els.filter.value && !tr.dataset.text.includes(els.filter.value.toLowerCase())) tr.classList.add('hidden');
  const pane = $('pane-network');
  const stick = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 20;
  els.netList.appendChild(tr);
  while (els.netList.childElementCount > 3000) els.netList.firstChild.remove();
  els.netCount.textContent = els.netList.childElementCount;
  if (stick) pane.scrollTop = pane.scrollHeight;
  if (failed || ev.status >= 500) bumpErrors();
  if (failed && ev.error) logLine('error', `${ev.method} ${url} ล้มเหลว: ${ev.error}`, null, ev.time);
  else if (ev.status >= 400) logLine(ev.status >= 500 ? 'error' : 'warn', `${ev.method} ${url} ${ev.status}`, null, ev.time);
}

function enabledLevels() {
  return new Set([...els.levels.querySelectorAll('input:checked')].map((i) => i.value));
}
function applyFilter(row, levels = enabledLevels()) {
  const lv = row.dataset.level;
  const q = els.filter.value.toLowerCase();
  const levelOk = !['log', 'info', 'warn', 'error', 'debug'].includes(lv) || levels.has(lv);
  const textOk = !q || row.textContent.toLowerCase().includes(q);
  row.classList.toggle('hidden', !(levelOk && textOk));
}
function refilter() {
  const levels = enabledLevels();
  els.consoleList.querySelectorAll('.msg').forEach((r) => applyFilter(r, levels));
  const q = els.filter.value.toLowerCase();
  els.netList.querySelectorAll('tr').forEach((tr) => tr.classList.toggle('hidden', !!q && !tr.dataset.text.includes(q)));
}

function clearLogs() {
  els.consoleList.innerHTML = '';
  els.netList.innerHTML = '';
  els.netCount.textContent = '';
  errorCount = 0;
  els.errBadge.classList.add('hidden');
}

function setStatus(s) { els.status.textContent = s; els.status.title = s; }

// ---------------- messages from pages (bridge.js) ----------------
window.addEventListener('message', (e) => {
  const d = e.data;
  if (!d || !d.__mybrowser) return;
  const f = frames.find((fr) => fr.iframe.contentWindow === e.source);
  if (!f) return;
  f.bridge = true;
  autoclick.onMessage(f, d);
  switch (d.type) {
    case 'console':
      logLine(d.level, d.text, f, d.time);
      break;
    case 'network':
      if (!state.proxy) addNet({ ...d, url: realUrl(d.url) }); // ถ้าใช้ proxy เซิร์ฟเวอร์บันทึกให้แล้ว
      break;
    case 'ready':
    case 'location':
      if (f === frames[0]) {
        const real = realUrl(d.href);
        if (document.activeElement !== els.url) els.url.value = real;
        currentUrl = real;
        history.replaceState(null, '', '?url=' + encodeURIComponent(real));
        setTitle(d.title || '');
        if (d.type === 'ready') setStatus(`${d.title || real}${d.loadMs ? ' · โหลด ' + d.loadMs + ' ms' : ''}`);
      }
      if (d.type === 'ready') f.bar.className = 'loading done';
      break;
    case 'navigate':
      load(d.url);
      break;
    case 'eval-result': {
      pendingEval.delete(d.id + ':' + frames.indexOf(f));
      const row = logLine('result', '← ' + d.text, f, d.time);
      if (!d.ok) { row.classList.add('fail'); bumpErrors(); }
      break;
    }
  }
});

// ---------------- eval ----------------
els.evalForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = els.evalInput.value.trim();
  if (!code) return;
  evalHistory.push(code);
  if (evalHistory.length > 100) evalHistory.shift();
  localStorage.setItem('mybrowser.evalHistory', JSON.stringify(evalHistory));
  evalPos = evalHistory.length;
  els.evalInput.value = '';
  logLine('cmd', '› ' + code);
  if (!frames.length || !currentSrc) { logLine('warn', 'ยังไม่ได้เปิดหน้าเว็บ'); return; }
  const id = ++evalSeq;
  frames.forEach((f, i) => {
    pendingEval.set(id + ':' + i, f);
    sendCmd(f, { cmd: 'eval', id, code });
  });
  setTimeout(() => {
    frames.forEach((f, i) => {
      if (pendingEval.delete(id + ':' + i)) {
        logLine('warn', 'หน้าเว็บไม่ตอบกลับ — ' + (state.proxy
          ? 'หน้าอาจยังโหลดไม่เสร็จ'
          : 'โหมดเปิดตรงต้องใส่ <script src="' + location.origin + '/bridge.js"></script> ในเว็บก่อน'), f);
      }
    });
  }, 2000);
});
els.evalInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp' && evalPos > 0) { els.evalInput.value = evalHistory[--evalPos]; e.preventDefault(); }
  if (e.key === 'ArrowDown') {
    evalPos = Math.min(evalHistory.length, evalPos + 1);
    els.evalInput.value = evalHistory[evalPos] || '';
    e.preventDefault();
  }
});

// ---------------- network stream from server ----------------
function connectEvents() {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    if (!state.proxy) return;
    try {
      const ev = JSON.parse(m.data);
      if (ev.type === 'net') addNet(ev);
    } catch { /* ignore */ }
  };
}

// ---------------- UI wiring ----------------
els.urlForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const picked = suggestIndex >= 0 ? els.history.children[suggestIndex]?.textContent : null;
  hideHistory();
  load(picked || els.url.value);
  els.url.blur();
});
els.url.addEventListener('focus', () => { els.url.select(); renderHistory(); });
els.url.addEventListener('input', renderHistory);
els.url.addEventListener('blur', hideHistory);
els.url.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' && moveSuggest(1)) e.preventDefault();
  else if (e.key === 'ArrowUp' && moveSuggest(-1)) e.preventDefault();
  else if (e.key === 'Escape') hideHistory();
});
$('btnReload').onclick = reload;
$('btnBack').onclick = () => frames.forEach((f) => sendCmd(f, { cmd: 'back' }));
$('btnForward').onclick = () => frames.forEach((f) => sendCmd(f, { cmd: 'forward' }));
$('btnOpen').onclick = () => currentUrl && window.open(currentUrl, '_blank', 'noopener');
$('btnInspector').onclick = () => fetch('/api/inspector');

function setTitle(t) {
  document.title = (t ? t + ' — ' : '') + 'MyBrowser';
  if (desktop) fetch('/api/title?t=' + encodeURIComponent(t)).catch(() => {});
}
els.proxy.onchange = () => { state.proxy = els.proxy.checked; save(); if (currentUrl) load(currentUrl); updateLock(); };
els.device.onchange = () => selectDevice(els.device.value);
const onSize = () => {
  state.w = Math.max(200, Math.min(4000, +els.w.value || 0));
  state.h = Math.max(200, Math.min(4000, +els.h.value || 0));
  state.deviceId = 'responsive';
  save(); syncControls(); renderFrames();
};
els.w.onchange = onSize;
els.h.onchange = onSize;
$('btnRotate').onclick = () => {
  state.rotated = !state.rotated;
  [state.w, state.h] = [state.h, state.w];
  save(); syncControls(); renderFrames();
};
els.zoom.onchange = () => { state.zoom = els.zoom.value; save(); layout(); };
els.multi.onchange = () => { state.multi = els.multi.checked; save(); syncControls(); renderFrames(); };
els.preserve.onchange = () => { state.preserve = els.preserve.checked; save(); };
const toggleDevtools = () => {
  state.devtools = !state.devtools; save(); syncControls(); layout();
  if (state.devtools) els.evalInput.focus();
};
$('btnConsole').onclick = toggleDevtools;
$('btnClear').onclick = clearLogs;
els.filter.oninput = refilter;
els.levels.onchange = refilter;
document.querySelectorAll('.tab').forEach((t) => {
  t.onclick = () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    for (const name of ['console', 'network', 'autoclick']) $('pane-' + name).classList.toggle('hidden', t.dataset.tab !== name);
    // ช่องค้นหาและตัวกรองระดับ log ใช้กับ Console/Network เท่านั้น
    const logs = t.dataset.tab !== 'autoclick';
    for (const id of ['filter', 'levels']) $(id).style.visibility = logs ? '' : 'hidden';
  };
});
els.empty.addEventListener('click', (e) => {
  const a = e.target.closest('[data-url]');
  if (a) { e.preventDefault(); load(a.dataset.url); }
});

// ลากขอบ DevTools เพื่อปรับความสูง
$('resizer').addEventListener('mousedown', (e) => {
  e.preventDefault();
  const startY = e.clientY, startH = els.devtools.offsetHeight;
  document.body.style.cursor = 'ns-resize';
  frames.forEach((f) => (f.iframe.style.pointerEvents = 'none'));
  const move = (ev) => {
    state.dtHeight = Math.max(120, Math.min(window.innerHeight * 0.8, startH + startY - ev.clientY));
    els.devtools.style.height = state.dtHeight + 'px';
    layout();
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    document.body.style.cursor = '';
    frames.forEach((f) => (f.iframe.style.pointerEvents = ''));
    save();
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
});

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'l') { e.preventDefault(); els.url.focus(); }
  else if (mod && !e.shiftKey && e.key.toLowerCase() === 'r') { e.preventDefault(); reload(); }
  else if (e.key === 'F12' || (mod && e.key === '`')) { e.preventDefault(); toggleDevtools(); }
  else if (desktop && mod && e.shiftKey && e.key.toLowerCase() === 'i') { e.preventDefault(); $('btnInspector').click(); }
  else if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); $('btnBack').click(); }
  else if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); $('btnForward').click(); }
});

new ResizeObserver(() => layout()).observe(els.stage);

autoclick.init({
  frames: () => frames,
  log: (level, text, f) => logLine(level, text, f),
  sendCmd,
});

// ---------------- start ----------------
fillDevices();
renderHistory();
syncControls();
updateLock();
connectEvents();
refreshTargets();
fetch('/api/info').then((r) => r.json()).then((info) => {
  desktop = !!info.desktop;
  document.body.classList.toggle('desktop', desktop);
  $('btnInspector').classList.toggle('hidden', !desktop);
  $('btnOpen').classList.toggle('hidden', desktop); // ในแอพ desktop ไม่มีแท็บใหม่ให้เปิด
}).catch(() => {});
const startUrl = new URLSearchParams(location.search).get('url');
if (startUrl) load(startUrl);
