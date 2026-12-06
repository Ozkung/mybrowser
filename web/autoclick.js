// Auto Click: คลิกซ้ำ / บันทึกและเล่นซ้ำ / สุ่มคลิก
// ส่งคำสั่งไปที่ bridge.js ในหน้าเว็บที่ทดสอบทีละขั้น และรอผลก่อนทำขั้นถัดไป
// จึงทำงานต่อได้แม้หน้าเว็บจะเปลี่ยนหน้า (รอจนหน้าใหม่โหลดเสร็จก่อน)

const $ = (id) => document.getElementById(id);

let ctx;                 // { frames(), log(level, text, frame), sendCmd(frame, msg) }
let running = null;      // { mode, stop: boolean }
let recording = false;
let steps = JSON.parse(localStorage.getItem('mybrowser.steps') || '[]');
let stepSeq = 0;
const waiters = new Map(); // id → resolve

const saveSteps = () => localStorage.setItem('mybrowser.steps', JSON.stringify(steps));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (id, def) => { const v = parseInt($(id).value, 10); return Number.isFinite(v) && v >= 0 ? v : def; };

// ---------------- frame readiness ----------------
// แต่ละ frame มี promise "พร้อม" ที่ resolve เมื่อ bridge ส่ง ready มา
function markLoading(f) {
  if (f.readyState === 'loading') return;
  f.readyState = 'loading';
  f.readyPromise = new Promise((r) => (f.readyResolve = r));
}
function markReady(f) {
  f.readyState = 'ready';
  if (f.readyResolve) f.readyResolve();
  f.readyPromise = Promise.resolve();
}
async function waitReady(f, timeout = 15000) {
  if (!f.readyPromise) markLoading(f);
  const ok = await Promise.race([f.readyPromise.then(() => true), sleep(timeout).then(() => false)]);
  if (!ok) throw new Error('หน้าเว็บไม่ตอบสนอง (ไม่มี bridge หรือโหลดไม่เสร็จ)');
}

async function runStep(f, step) {
  await waitReady(f);
  const id = ++stepSeq;
  const res = await new Promise((resolve) => {
    waiters.set(id, resolve);
    ctx.sendCmd(f, { cmd: 'step', id, step });
    // ถ้าหน้าเปลี่ยนไประหว่างทำ ถือว่าขั้นนี้สำเร็จ (การคลิกทำให้เปลี่ยนหน้า)
    setTimeout(() => {
      if (waiters.delete(id)) resolve(f.readyState === 'loading' ? { ok: true, navigated: true } : { ok: false, error: 'หน้าเว็บไม่ตอบกลับ' });
    }, (step.timeout || 5000) + 2000);
  });
  return res;
}

// ---------------- runner ----------------
function setRunning(mode) {
  running = mode ? { mode, stop: false } : null;
  for (const b of document.querySelectorAll('[data-ac-start]')) b.disabled = !!mode;
  for (const b of document.querySelectorAll('[data-ac-stop]')) b.disabled = !mode;
  $('acRecord').disabled = !!mode;
  updateRunningDot();
}

function status(id, text) { $(id).textContent = text; }

/** รันงานเดียวกันบนทุก frame (โหมดหลายจอ) พร้อมกัน */
async function runOnFrames(mode, statusId, body) {
  const frames = ctx.frames();
  if (!frames.length) { ctx.log('warn', 'Auto Click: ยังไม่ได้เปิดหน้าเว็บ'); return; }
  setRunning(mode);
  const started = Date.now();
  try {
    const results = await Promise.all(frames.map((f) => body(f).catch((e) => ({ error: e.message }))));
    const errs = results.filter((r) => r && r.error);
    errs.forEach((r) => ctx.log('error', 'Auto Click หยุด: ' + r.error));
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    const stopped = running && running.stop;
    status(statusId, (stopped ? 'หยุดแล้ว' : errs.length ? 'ล้มเหลว' : 'เสร็จแล้ว') + ` (${secs} วินาที)`);
  } finally {
    setRunning(null);
  }
}

// ---- 1. ตั้งเวลาคลิก (หลาย action) ----
// action = { id, on, selector, text, count, every, unit, start: 'now'|'delay'|'time', delay, time }
const UNITS = { ms: 1, s: 1000, m: 60000 };
let actions = JSON.parse(localStorage.getItem('mybrowser.actions') || 'null') || [newAction()];
const tasks = new Map();   // action id → { stop, timer }
let pickingFor = null;     // action id ที่กำลังเลือก element

function newAction() {
  return { id: Date.now() + Math.random(), on: true, selector: '', text: '', count: 10, every: 1, unit: 's', start: 'now', delay: 5, time: '' };
}
const saveActions = () => localStorage.setItem('mybrowser.actions', JSON.stringify(actions));

function fmtClock(ms) {
  const t = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
}

/** เวลาที่จะเริ่ม (timestamp) ตามการตั้งค่าของ action */
function startAt(a) {
  if (a.start === 'delay') return Date.now() + Math.max(0, +a.delay || 0) * 1000;
  if (a.start === 'time' && a.time) {
    const [h, m, sec] = a.time.split(':').map((x) => parseInt(x, 10) || 0);
    const d = new Date();
    d.setHours(h, m, sec || 0, 0);
    if (d.getTime() < Date.now() - 500) d.setDate(d.getDate() + 1); // เลยเวลาแล้ว → พรุ่งนี้
    return d.getTime();
  }
  return Date.now();
}

function setActionStatus(a, text, cls = '') {
  const row = document.querySelector(`tr[data-id="${a.id}"]`);
  if (!row) return;
  const st = row.querySelector('.st');
  st.textContent = text;
  st.className = 'st ' + cls;
  row.classList.toggle('on', tasks.has(a.id));
  row.querySelector('.run').textContent = tasks.has(a.id) ? '■' : '▶';
  row.querySelector('.run').title = tasks.has(a.id) ? 'หยุด action นี้' : 'เริ่ม action นี้';
}

function updateRunningDot() {
  document.body.classList.toggle('ac-running', tasks.size > 0 || !!running);
}

async function runAction(a) {
  if (tasks.has(a.id)) return;
  const selector = a.selector.trim();
  if (!selector) { setActionStatus(a, 'ยังไม่ได้เลือก element', 'err'); return; }
  const frames = ctx.frames();
  if (!frames.length) { setActionStatus(a, 'ยังไม่ได้เปิดหน้าเว็บ', 'err'); return; }
  const task = { stop: false };
  tasks.set(a.id, task);
  updateRunningDot();

  const count = Math.max(0, parseInt(a.count, 10) || 0);
  const period = Math.max(10, (parseFloat(a.every) || 0) * (UNITS[a.unit] || 1));
  const t0 = startAt(a);
  const stopOnError = $('acStopOnError').checked;
  const label = `Action ${actions.indexOf(a) + 1}`;

  // นับถอยหลังก่อนเริ่ม
  while (!task.stop && Date.now() < t0) {
    setActionStatus(a, '⏱ เริ่มใน ' + fmtClock(t0 - Date.now()), 'wait');
    await sleep(Math.min(250, t0 - Date.now()));
  }
  if (!task.stop) ctx.log('info', `${label}: เริ่มคลิก ${selector} ${count || 'ไม่จำกัด'} ครั้ง ทุก ${a.every} ${a.unit === 'ms' ? 'ms' : a.unit === 's' ? 'วินาที' : 'นาที'}`);

  let ok = 0, fail = 0, error = '';
  const started = Date.now();
  await Promise.all(frames.map(async (f) => {
    const primary = f === frames[0];
    for (let i = 0; count === 0 || i < count; i++) {
      // ตั้งเวลาจากจุดเริ่ม เพื่อให้ความถี่คงที่ ไม่เพี้ยนสะสม
      const due = started + i * period;
      while (!task.stop && Date.now() < due) await sleep(Math.min(200, due - Date.now()));
      if (task.stop) return;
      const res = await runStep(f, { action: 'click', selector, timeout: Math.min(3000, Math.max(500, period)) });
      if (primary) {
        if (res.ok) ok++; else fail++;
        setActionStatus(a, `🖱 ${ok}${count ? '/' + count : ''}${fail ? ' · พลาด ' + fail : ''}`, fail ? 'err' : 'active');
      }
      if (!res.ok && stopOnError) { error = res.error; task.stop = true; return; }
    }
  }));

  const wasStopped = task.stop && !error;
  tasks.delete(a.id);
  updateRunningDot();
  if (error) { setActionStatus(a, '✕ ' + error, 'err'); ctx.log('error', `${label}: ${error}`); }
  else setActionStatus(a, `${wasStopped ? 'หยุดแล้ว' : '✓ เสร็จ'} · คลิก ${ok} ครั้ง${fail ? ' · พลาด ' + fail : ''}`, fail ? 'err' : '');
}

function stopAction(a) {
  const t = tasks.get(a.id);
  if (t) t.stop = true;
}

function renderActions() {
  const body = $('acActions');
  body.innerHTML = '';
  actions.forEach((a, i) => {
    const tr = document.createElement('tr');
    tr.dataset.id = a.id;
    tr.innerHTML = `
      <td><input type="checkbox" class="en" title="รวมใน &quot;เริ่มทั้งหมด&quot;"> <b>${i + 1}</b></td>
      <td class="sel"><div>
        <button class="pick" title="ชี้แล้วคลิก element ในหน้าเว็บ">🎯</button>
        <input class="selector" placeholder="CSS selector เช่น #buy" spellcheck="false">
      </div></td>
      <td><input type="number" class="count" min="0" title="จำนวนครั้ง (0 = ไม่จำกัด)"> ครั้ง</td>
      <td><input type="number" class="every" min="0" step="any" title="ความถี่">
        <select class="unit"><option value="ms">ms</option><option value="s">วินาที</option><option value="m">นาที</option></select></td>
      <td><select class="start">
          <option value="now">ทันที</option><option value="delay">หลังจาก (วินาที)</option><option value="time">เวลา</option>
        </select>
        <input class="when"></td>
      <td class="st"></td>
      <td class="del"><button class="run"></button> <button class="rm" title="ลบ action">✕</button></td>`;
    const q = (c) => tr.querySelector('.' + c);
    q('en').checked = a.on;
    q('selector').value = a.selector;
    q('selector').title = a.text || '';
    q('count').value = a.count;
    q('every').value = a.every;
    q('unit').value = a.unit;
    q('start').value = a.start;
    const syncWhen = () => {
      const w = q('when');
      w.classList.toggle('hidden', a.start === 'now');
      if (a.start === 'time') { w.type = 'time'; w.step = 1; w.value = a.time || new Date(Date.now() + 60000).toTimeString().slice(0, 8); a.time = w.value; }
      else { w.type = 'number'; w.min = 0; w.value = a.delay; }
    };
    syncWhen();
    const bind = (cls, key, evt = 'change', fn = (v) => v) => q(cls).addEventListener(evt, (e) => {
      a[key] = fn(e.target.type === 'checkbox' ? e.target.checked : e.target.value); saveActions();
    });
    bind('en', 'on');
    bind('selector', 'selector', 'input');
    bind('count', 'count');
    bind('every', 'every');
    bind('unit', 'unit');
    q('start').addEventListener('change', (e) => { a.start = e.target.value; syncWhen(); saveActions(); });
    q('when').addEventListener('change', (e) => { if (a.start === 'time') a.time = e.target.value; else a.delay = e.target.value; saveActions(); });
    q('pick').onclick = () => togglePick(a);
    q('run').onclick = () => (tasks.has(a.id) ? stopAction(a) : runAction(a));
    q('rm').onclick = () => { stopAction(a); actions = actions.filter((x) => x !== a); saveActions(); renderActions(); };
    body.appendChild(tr);
    setActionStatus(a, tasks.has(a.id) ? '…' : '', tasks.has(a.id) ? 'active' : '');
  });
}

function togglePick(a) {
  const same = pickingFor === a.id;
  ctx.frames().forEach((f) => ctx.sendCmd(f, { cmd: 'pick-stop' }));
  document.querySelectorAll('.ac-table .pick').forEach((b) => b.classList.remove('on'));
  pickingFor = same ? null : a.id;
  if (!pickingFor) return;
  if (!ctx.frames().length) { setActionStatus(a, 'เปิดหน้าเว็บก่อน', 'err'); pickingFor = null; return; }
  document.querySelector(`tr[data-id="${a.id}"] .pick`).classList.add('on');
  setActionStatus(a, 'ชี้แล้วคลิก element ในหน้าเว็บ (Esc ยกเลิก)', 'wait');
  ctx.frames().forEach((f) => ctx.sendCmd(f, { cmd: 'pick-start' }));
}

// ---- 2. บันทึก & เล่นซ้ำ ----
function setRecordingState(on) {
  recording = on;
  $('acRecord').classList.toggle('rec', on);
  $('acRecord').textContent = on ? '■ หยุดบันทึก' : '● บันทึก';
  for (const b of document.querySelectorAll('[data-ac-start]')) b.disabled = on;
  ctx.frames().forEach((f) => ctx.sendCmd(f, { cmd: 'record', on }));
  status('acPlayStatus', on ? 'กำลังบันทึก… คลิกหรือพิมพ์ในหน้าเว็บได้เลย' : `${steps.length} ขั้น`);
}

function addStep(step) {
  const last = steps[steps.length - 1];
  // การพิมพ์ช่องเดิมซ้ำ ๆ ให้เก็บแค่ค่าล่าสุด
  if (last && step.action === 'type' && last.action === 'type' && last.selector === step.selector) {
    last.value = step.value;
  } else {
    steps.push(step);
  }
  saveSteps();
  renderSteps();
  status('acPlayStatus', `กำลังบันทึก… ${steps.length} ขั้น`);
}

function renderSteps(activeIndex = -1) {
  const list = $('acSteps');
  list.innerHTML = '';
  if (!steps.length) {
    list.innerHTML = '<li class="muted">ยังไม่มีขั้นตอน — กด ● บันทึก แล้วคลิกในหน้าเว็บ</li>';
    return;
  }
  const label = { click: '🖱 คลิก', type: '⌨ พิมพ์', enter: '↵ Enter' };
  steps.forEach((s, i) => {
    const li = document.createElement('li');
    if (i === activeIndex) li.className = 'active';
    const a = document.createElement('span'); a.className = 'act'; a.textContent = label[s.action] || s.action;
    const sel = document.createElement('code'); sel.textContent = s.selector; sel.title = s.selector;
    const extra = document.createElement('span'); extra.className = 'muted';
    extra.textContent = s.action === 'type' ? ` = "${s.value}"` : s.text ? ` "${s.text}"` : '';
    const del = document.createElement('button'); del.textContent = '✕'; del.title = 'ลบขั้นนี้';
    del.onclick = () => { steps.splice(i, 1); saveSteps(); renderSteps(); };
    li.append(a, sel, extra, del);
    list.appendChild(li);
  });
}

function startPlay() {
  if (!steps.length) { status('acPlayStatus', 'ยังไม่มีขั้นตอนให้เล่น'); return; }
  const loops = num('acLoops', 1);
  const delay = num('acDelay', 500);
  const plan = steps.map((s) => ({ ...s }));
  ctx.log('info', `Auto Click: เล่น ${plan.length} ขั้น × ${loops || 'ไม่จำกัด'} รอบ`);
  runOnFrames('play', 'acPlayStatus', async (f) => {
    const primary = f === ctx.frames()[0];
    for (let loop = 0; loops === 0 || loop < loops; loop++) {
      for (let i = 0; i < plan.length; i++) {
        if (running.stop) return {};
        if (primary) { renderSteps(i); status('acPlayStatus', `รอบ ${loop + 1}${loops ? '/' + loops : ''} · ขั้น ${i + 1}/${plan.length}`); }
        const res = await runStep(f, plan[i]);
        if (!res.ok) return { error: `ขั้น ${i + 1} (${plan[i].action} ${plan[i].selector}): ${res.error}` };
        await sleep(delay);
      }
    }
    if (primary) renderSteps();
    return {};
  });
}

// ---- 3. สุ่มคลิก ----
function startMonkey() {
  const count = num('acMonkeyCount', 100);
  const interval = Math.max(10, num('acMonkeyInterval', 300));
  const stayOnSite = $('acStay').checked;
  ctx.log('info', `Auto Click: สุ่มคลิก ${count || 'ไม่จำกัด'} ครั้ง ทุก ${interval} ms`);
  runOnFrames('monkey', 'acMonkeyStatus', async (f) => {
    const primary = f === ctx.frames()[0];
    for (let i = 0; count === 0 || i < count; i++) {
      if (running.stop) break;
      const res = await runStep(f, { action: 'random', stayOnSite });
      if (primary) status('acMonkeyStatus', `${i + 1}${count ? '/' + count : ''}` + (res.info ? ' · ' + res.info : res.error ? ' · ' + res.error : ''));
      await sleep(interval);
    }
    return {};
  });
}

function stopAll() {
  if (running) running.stop = true;
}

// ---------------- messages ----------------
/** เรียกจาก app.js เมื่อได้ข้อความจาก bridge */
export function onMessage(f, d) {
  switch (d.type) {
    case 'ready':
      markReady(f);
      if (recording) ctx.sendCmd(f, { cmd: 'record', on: true }); // หน้าใหม่ → บันทึกต่อ
      break;
    case 'unload':
      markLoading(f);
      break;
    case 'picked':
      ctx.frames().forEach((fr) => fr !== f && ctx.sendCmd(fr, { cmd: 'pick-stop' }));
      document.querySelectorAll('.ac-table .pick').forEach((b) => b.classList.remove('on'));
      {
        const a = actions.find((x) => x.id === pickingFor);
        pickingFor = null;
        if (!a) break;
        if (!d.cancelled) {
          a.selector = d.selector;
          a.text = d.text || '';
          saveActions();
          const input = document.querySelector(`tr[data-id="${a.id}"] .selector`);
          if (input) { input.value = d.selector; input.title = a.text; }
          setActionStatus(a, `เลือก <${d.tag}>${d.text ? ' "' + d.text + '"' : ''}`);
        } else setActionStatus(a, 'ยกเลิกการเลือก');
      }
      break;
    case 'recorded':
      if (recording) addStep(d.step);
      break;
    case 'step-done': {
      const r = waiters.get(d.id);
      if (r) { waiters.delete(d.id); r(d); }
      break;
    }
  }
}

/** เรียกเมื่อ frame เริ่มโหลด URL ใหม่ */
export function onFrameLoading(f) { markLoading(f); }

export function init(c) {
  ctx = c;
  $('acAdd').onclick = () => {
    const last = actions[actions.length - 1];
    actions.push(last ? { ...last, id: Date.now() + Math.random(), selector: '', text: '' } : newAction());
    saveActions(); renderActions();
  };
  $('acStartAll').onclick = () => {
    const list = actions.filter((a) => a.on);
    if (!list.length) ctx.log('warn', 'Auto Click: ยังไม่ได้ติ๊กเลือก action');
    list.forEach((a) => runAction(a));
  };
  $('acStopAll').onclick = () => actions.forEach(stopAction);
  $('acPlay').onclick = startPlay;
  $('acMonkeyStart').onclick = startMonkey;
  document.querySelectorAll('[data-ac-stop]').forEach((b) => (b.onclick = stopAll));
  $('acRecord').onclick = () => setRecordingState(!recording);
  $('acClearSteps').onclick = () => { steps = []; saveSteps(); renderSteps(); status('acPlayStatus', ''); };
  $('acExport').onclick = async () => {
    const json = JSON.stringify(steps, null, 2);
    try { await navigator.clipboard.writeText(json); status('acPlayStatus', 'คัดลอกขั้นตอน (JSON) แล้ว'); }
    catch { prompt('คัดลอกขั้นตอน:', JSON.stringify(steps)); }
  };
  $('acImport').onclick = () => {
    const s = prompt('วางขั้นตอน (JSON):');
    if (!s) return;
    try {
      const arr = JSON.parse(s);
      if (!Array.isArray(arr)) throw new Error('ต้องเป็น array');
      steps = arr; saveSteps(); renderSteps(); status('acPlayStatus', `นำเข้า ${steps.length} ขั้น`);
    } catch (e) { status('acPlayStatus', 'JSON ไม่ถูกต้อง: ' + e.message); }
  };
  // จำค่าที่ตั้งไว้
  for (const id of ['acLoops', 'acDelay', 'acMonkeyCount', 'acMonkeyInterval']) {
    const k = 'mybrowser.' + id;
    if (localStorage.getItem(k) != null) $(id).value = localStorage.getItem(k);
    $(id).addEventListener('change', () => localStorage.setItem(k, $(id).value));
  }
  setRunning(null);
  renderActions();
  renderSteps();
  status('acPlayStatus', steps.length ? `${steps.length} ขั้น` : '');
}
