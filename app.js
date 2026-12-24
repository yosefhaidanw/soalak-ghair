'use strict';
(() => {
const $ = (id) => document.getElementById(id);
const app = $('app'), bar = $('bar'), sheet = $('sheet'), drain = $('drain');
const CATS = JSON.parse(document.body.dataset.cats);
const COLORS = ['#ff5a5f', '#2fa8ff', '#23c483', '#ffb000', '#b07cff', '#ff8a3d', '#00c2c7', '#ff6fb5',
  '#9bd13c', '#6c8cff', '#e0a77b', '#f9e04c', '#7fd6c2', '#d98cff', '#c7c2d6', '#ff9e9e'];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- أدوات ---------- */
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('sg.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { v === null ? localStorage.removeItem('sg.' + k) : localStorage.setItem('sg.' + k, JSON.stringify(v)); } catch {} },
};
function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
const press = (el, on) => el.setAttribute('aria-pressed', on ? 'true' : 'false');
const NS = 'http://www.w3.org/2000/svg';
function mark(odd) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 100 100');
  s.setAttribute('class', odd ? 'mark odd' : 'mark');
  s.setAttribute('aria-hidden', 'true');
  const g = document.createElementNS(NS, 'g');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', 'M27 34a23 23 0 1 1 34 20c-7 4-11 8-11 17');
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('cx', 50); c.setAttribute('cy', 88); c.setAttribute('r', 9);
  g.append(p, c); s.append(g);
  return s;
}
const token = (p, size = '', odd = false) =>
  h('span.tok' + (size ? '.' + size : ''), { style: `--c:${COLORS[p.color % COLORS.length]}`, title: p.name }, mark(odd));
const button = (label, onclick, cls = '', more = {}) => h('button.btn' + cls, { type: 'button', onclick, ...more }, label);
const count = (n, one, two, few, many) => n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`;
const names = (list) => list.length < 2 ? list.join('') : list.slice(0, -1).join('، ') + ' و' + list.at(-1);

let toastTimer;
function toast(text) {
  $('toast').textContent = text; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3200);
}

/* ---------- صوت ---------- */
let audio, muted = store.get('muted', false);
addEventListener('pointerdown', () => {
  try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state !== 'running') audio.resume(); } catch {}
});
function beep(notes, type = 'triangle', vol = .12) {
  if (muted || !audio || audio.state !== 'running') return;
  notes.forEach(([f, at, len]) => {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + len);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len);
  });
}
const sfx = {
  tick: () => beep([[880, 0, .06]], 'square', .04),
  go: () => beep([[520, 0, .12], [780, .1, .2]]),
  pop: () => beep([[300, 0, .08], [600, .05, .12]]),
  end: () => beep([[330, 0, .25], [247, .18, .4]]),
  win: () => beep([[523, 0, .2], [659, .12, .2], [784, .24, .2], [1047, .36, .5]]),
  lose: () => beep([[392, 0, .25], [370, .2, .25], [349, .4, .6]]),
};
const buzz = (p) => { try { if (!muted) navigator.vibrate?.(p); } catch {} };

/* ---------- الشاشة لا تنام أثناء اللعب ---------- */
let lock;
async function awake() {
  try { if (S && !document.hidden && (!lock || lock.released)) lock = await navigator.wakeLock?.request('screen'); } catch {}
}

/* ---------- اتصال ---------- */
let ws, tries = 0, S = null, onOpen = null, retry, busy = false;
let session = store.get('session', null);
const pathCode = () => location.pathname.match(/^\/(\d{4})$/)?.[1];

function send(t, data) {
  if (ws?.readyState === 1) { ws.send(JSON.stringify({ t, ...data })); return true; }
  return false;
}
function connect() {
  clearTimeout(retry);
  if (ws) { ws.onclose = null; ws.close(); }
  const sock = ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  sock.onopen = () => {
    tries = 0; $('net').hidden = true;
    if (session) send('resume', session);
    else if (onOpen) { onOpen(); onOpen = null; }
  };
  sock.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } receive(m); };
  sock.onclose = () => {
    if (S || onOpen) $('net').hidden = false;
    retry = setTimeout(connect, Math.min(6000, 400 * 2 ** tries++));
  };
}
let pongTimer;
function check() {
  if (!ws || ws.readyState > 1) return connect();
  if (!send('ping')) return;
  clearTimeout(pongTimer);
  pongTimer = setTimeout(connect, 5000);
}
setInterval(() => { if (!document.hidden) check(); }, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !replaced) { check(); awake(); } });
addEventListener('online', () => { if (!replaced) connect(); });

let replaced = false;
function receive(m) {
  switch (m.t) {
    case 'pong': clearTimeout(pongTimer); break;
    case 'joined':
      busy = false;
      session = { code: m.code, token: m.token }; store.set('session', session);
      history.replaceState(null, '', '/' + m.code);
      break;
    case 'state': show(m); break;
    case 'error': busy = false; toast(m.m); home.free?.(); break;
    case 'lost': {
      const was = S; forget();
      if (was) toast('انتهت هذه الغرفة، افتحوا غرفة جديدة');
      home(); break;
    }
    case 'kicked': forget(); history.replaceState(null, '', '/'); home(); toast('أخرجك المضيف من الغرفة'); break;
    case 'replaced':
      replaced = true; clearInterval(retry); ws.onclose = null; S = null; bar.hidden = true; stopClock();
      app.replaceChildren(h('div.hush.stack', null, h('h1', null, 'اللعبة مفتوحة في نافذة أخرى'),
        button('العب من هنا', () => { replaced = false; connect(); })));
  }
}
function forget() { session = null; S = null; store.set('session', null); stopClock(); if (sheet.open) sheet.close(); }

/* ---------- المؤقت ---------- */
let endAt = 0, total = 1, clockTimer, lastTick = 0, onZero = null;
function stopClock() { clearInterval(clockTimer); endAt = 0; drain.style.transition = 'none'; drain.style.transform = 'scaleY(0)'; }
function setClock(left, fresh) {
  if (!left) return stopClock();
  const end = performance.now() + left;
  if (!fresh && Math.abs(end - endAt) < 500) return;
  if (fresh) total = left;
  endAt = end; lastTick = 0;
  drain.style.transition = 'none';
  drain.style.transform = `scaleY(${Math.min(1, left / total)})`;
  drain.getBoundingClientRect();
  if (!calm.matches) drain.style.transition = `transform ${left}ms linear`;
  if (!calm.matches) drain.style.transform = 'scaleY(0)';
  clearInterval(clockTimer); clockTimer = setInterval(paintClock, 200); paintClock();
}
function paintClock() {
  const ms = endAt - performance.now(), sec = Math.max(0, Math.ceil(ms / 1000));
  const el = bar.querySelector('.clock');
  if (el) {
    el.textContent = sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : sec;
    el.classList.toggle('low', sec <= 5 && S?.phase !== 'count');
  }
  if (calm.matches) drain.style.transform = `scaleY(${Math.max(0, ms / total)})`;
  if (sec !== lastTick) {
    lastTick = sec;
    const three = app.querySelector('.three');
    if (three) { three.textContent = Math.max(1, Math.min(3, sec)); sfx.tick(); }
    else if (sec <= 5 && sec > 0 && ['answer', 'vote'].includes(S?.phase)) sfx.tick();
  }
  if (ms <= 0 && onZero) { const f = onZero; onZero = null; f(); }
}

/* ---------- الشاشة الأولى ---------- */
function tone(name, color) {
  document.body.dataset.tone = name;
  document.querySelector('meta[name=theme-color]').content = color || getComputedStyle(document.body).getPropertyValue('--bg').trim();
}
function home() {
  app.classList.remove('dense');
  S = null; screenKey = ''; bar.hidden = true; stopClock(); tone('sun');
  const code = pathCode();
  const name = h('input.field', { id: 'name', maxlength: '14', placeholder: 'اسمك', autocomplete: 'nickname', enterkeyhint: code ? 'go' : 'done', 'aria-label': 'اسمك', value: '' });
  name.value = store.get('name', '');
  const num = h('input.field', { id: 'code', inputmode: 'numeric', maxlength: '4', placeholder: 'رمز الغرفة', autocomplete: 'off', 'aria-label': 'رمز الغرفة' });
  const enter = (t, data) => {
    const n = name.value.trim();
    if (!n) { name.focus(); return toast('اكتب اسمك أولاً'); }
    if (busy) return;
    busy = true; store.set('name', n);
    const go = () => send(t, { name: n, ...data });
    if (!go()) { onOpen = go; $('net').textContent = 'السيرفر يستيقظ، لحظات…'; $('net').hidden = false; setTimeout(() => { $('net').textContent = 'انقطع الاتصال، نعيد المحاولة…'; }, 60000); }
  };
  const join = (c) => {
    c = String(c).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
    if (!/^\d{4}$/.test(c)) { num.focus(); return toast('رمز الغرفة أربعة أرقام'); }
    enter('join', { code: c });
  };
  const crowd = h('div.crowd', { 'aria-hidden': 'true' });
  const odd = Math.floor(Math.random() * 10);
  for (let i = 0; i < 15; i++) {
    const b = h('button', { type: 'button', tabindex: '-1', onclick: () => { b.firstChild.classList.toggle('odd'); sfx.pop(); } }, mark(false));
    crowd.append(b);
  }
  setTimeout(() => crowd.children[odd]?.firstChild.classList.add('odd'), 600);

  app.replaceChildren(crowd,
    h('div', null, h('h1.name-logo', null, 'سؤالك غير'),
      h('p', null, 'كلكم تجيبون عن السؤال نفسه، إلا واحداً سؤاله مختلف ولا يدري.')),
    h('form.stack.push', { onsubmit: (e) => { e.preventDefault(); if (code) join(code); else if (num.value) join(num.value); else name.blur(); } }, name,
      code
        ? [button(`ادخل الغرفة ${code}`, null, '', { type: 'submit' }),
          h('button.link', { type: 'button', onclick: () => { history.replaceState(null, '', '/'); home(); } }, 'لست من هذه الغرفة؟ ابدأ من جديد')]
        : [button('افتح غرفة جديدة', () => enter('create', { used: store.get('used', []) })),
          h('div.or', null, num, button('ادخل', null, '.alt', { type: 'submit' }))]),
    h('button.link', { type: 'button', onclick: rules }, 'كيف تُلعب؟'));
  home.free = () => {};
}

/* ---------- النوافذ ---------- */
function openSheet(title, ...body) {
  sheet.replaceChildren(h('h2', { id: 'sheet-title' }, title), ...body.flat());
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener('close', () => { sheet.kind = ''; });
const closeBtn = (label = 'تم') => button(label, () => sheet.close());

function rules() {
  sheet.kind = 'rules';
  openSheet('كيف تُلعب؟',
    h('ol.rules', null,
      h('li', null, 'يصل إلى كل هاتف سؤال. الأغلبية عندها السؤال نفسه، وواحد أو أكثر سؤاله مختلف. لا أحد يعرف من، ولا حتى صاحبه.'),
      h('li', null, 'اكتب إجابة قصيرة قبل أن ينزل لون الشاشة كله. إذا انتهى الوقت نأخذ ما كتبته.'),
      h('li', null, 'تظهر الإجابات على كل الشاشات مع سؤال المجموعة. إذا لم يكن سؤالك، فأنت المختلف: دافع عن إجابتك كأنها طبيعية.'),
      h('li', null, 'ناقشوا، ثم صوّتوا سراً. ينكشف المختلف إذا شكّ فيه نصف أصحاب السؤال الأساسي أو أكثر.')),
    h('h2', { style: 'font-size:26px' }, 'النقاط'),
    h('ul.rules', null,
      h('li', null, 'كشفت المختلف: نقطتان. إذا كان المختلفون أكثر من واحد: نقطة عن كل واحد.'),
      h('li', null, 'انكشف كل المختلفين: نقطة إضافية لكل أصحاب السؤال الأساسي.'),
      h('li', null, 'أنت المختلف وأفلتّ: 3 نقاط، و5 إذا لم يشكّ فيك أحد.'),
      h('li', null, 'في وضع المفاجأة: كل اتهام خاطئ يخصم نقطة من الجولة، ومن يعرف أنه لا يوجد مختلف يأخذ 3.')),
    closeBtn('فهمت'));
}

const LABEL = {
  odd: { 1: '1', 2: '2', 3: '3', x: 'مفاجأة' },
  level: { up: 'تصاعدية', 1: 'سهلة', 2: 'متوسطة', 3: 'صعبة' },
  reveal: { one: 'واحدة واحدة', all: 'كلها معاً' },
  talk: { 0: 'تلقائي', 60: 'دقيقة', 120: 'دقيقتان', 180: '3 دقائق', 300: '5 دقائق', '-1': 'بلا وقت' },
  fog: { false: 'قبل النقاش', true: 'بعد التصويت' },
};
function settings() {
  sheet.kind = 'settings';
  const c = S.cfg, host = S.me.host, top = sheet.scrollTop;
  const seg = (key, legend, opts, label, note) => h('fieldset.set', { disabled: !host }, h('legend', null, legend),
    h('div.seg', null, opts.map((o) => {
      const b = h('button', { type: 'button', onclick: () => send('cfg', { v: { [key]: o } }) }, label(o));
      press(b, c[key] === o); return b;
    })), note && h('p', null, note));
  const n = S.players.length;
  const oddNote = c.odd === 'x' ? 'العدد يتغير كل جولة ولا يعلنه أحد، وقد لا يكون هناك مختلف أصلاً.'
    : +c.odd > S.cap ? `عددكم الآن ${n}، لذلك سيكون العدد ${S.cap} حتى ينضم آخرون.`
    : 'المناسب: واحد حتى 6 لاعبين، اثنان من 7 إلى 9، ثلاثة من 10 فأكثر.';
  openSheet('إعدادات اللعبة',
    seg('odd', 'كم شخصاً سؤاله مختلف؟', ['1', '2', '3', 'x'], (o) => LABEL.odd[o], oddNote),
    seg('answer', 'وقت الإجابة بالثواني', [10, 15, 20, 30, 45], String),
    seg('talk', 'وقت النقاش', [0, 60, 120, 180, 300, -1], (o) => LABEL.talk[o], c.talk === 0 ? '20 ثانية لكل لاعب، ويمكنكم إنهاؤه قبل ذلك.' : null),
    seg('rounds', 'عدد الجولات', [3, 5, 7, 10, 15], String),
    seg('level', 'صعوبة الأسئلة', ['up', '1', '2', '3'], (o) => LABEL.level[o], 'كلما زادت الصعوبة تقاربت إجابات السؤالين وصعب كشف المختلف.'),
    seg('reveal', 'ظهور الإجابات', ['one', 'all'], (o) => LABEL.reveal[o]),
    seg('fog', 'سؤال المجموعة يظهر', [false, true], (o) => LABEL.fog[o], c.fog ? 'أصعب: حتى المختلف لا يعرف أنه هو. لا تقولوا أسئلتكم أثناء النقاش.' : null),
    h('fieldset.set', { disabled: !host }, h('legend', null, 'أنواع الأسئلة'),
      h('div.seg', null, Object.entries(CATS).map(([k, label]) => {
        const on = c.cats.includes(k);
        const b = h('button', { type: 'button', onclick: () => {
          const next = on ? c.cats.filter((x) => x !== k) : [...c.cats, k];
          if (!next.length) return toast('اترك نوعاً واحداً على الأقل');
          send('cfg', { v: { cats: next } });
        } }, label);
        press(b, on); return b;
      }))),
    closeBtn());
  sheet.scrollTop = top;
}
function menu() {
  sheet.kind = 'menu';
  const others = S.players.filter((p) => p.id !== S.me.id);
  openSheet(`الغرفة ${S.code}`, h('div.stack', null,
    button(muted ? 'شغّل الصوت' : 'أطفئ الصوت', () => { muted = !muted; store.set('muted', muted); menu(); }, '.alt.thin', { style: 'background:var(--soft)' }),
    button('كيف تُلعب؟', rules, '.alt.thin', { style: 'background:var(--soft)' }),
    button('ادعُ لاعباً', share, '.alt.thin', { style: 'background:var(--soft)' }),
    S.me.host && others.length > 0 && h('div', null, h('b', null, 'إخراج لاعب'),
      others.map((p) => {
        const b = h('button.link', { type: 'button', onclick: () => {
          if (!b.sure) { b.sure = true; b.textContent = 'اضغط للتأكيد'; return; }
          send('kick', { id: p.id }); sheet.close();
        } }, 'أخرجه');
        return h('div.kick', null, p.name, b);
      })),
    S.me.host && !['lobby', 'final'].includes(S.phase) && confirmBtn('أنهِ اللعبة وأعلن الفائز', () => send('finish')),
    confirmBtn('غادر الغرفة', () => { send('leave'); forget(); history.replaceState(null, '', '/'); home(); }),
    closeBtn('ارجع للعبة')));
}
function confirmBtn(label, act) {
  const b = button(label, () => {
    if (!b.sure) { b.sure = true; b.textContent = 'اضغط مرة أخرى للتأكيد'; return; }
    sheet.close(); act();
  }, '.alt.thin', { style: 'background:var(--soft)' });
  return b;
}
async function share() {
  const url = `${location.origin}/${S.code}`;
  if (navigator.share) {
    try { await navigator.share({ title: 'سؤالك غير', text: `ادخل غرفتنا ${S.code}`, url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('نُسخ الرابط'); } catch { toast(url); }
}

/* ---------- عرض الحالة ---------- */
let screenKey = '', update = null;
const P = (id) => S.players.find((p) => p.id === id) || { id, name: 'غادر', color: 14 };
const TONES = { lobby: 'sun', count: 'sky', answer: 'sky', reveal: 'rose', discuss: 'rose', vote: 'fire', result: 'mint', final: 'sun' };

function show(s) {
  S = s;
  if (['lobby', 'final'].includes(s.phase) === false) awake();
  const key = `${s.phase}${s.round}${s.me.active}${s.me.host && s.phase !== 'answer' && s.phase !== 'vote'}`;
  const fresh = key !== screenKey;
  if (fresh) {
    const samePhase = screenKey.startsWith(`${s.phase}${s.round}`);
    screenKey = key; onZero = null;
    tone(TONES[s.phase]);
    app.classList.toggle('dense', s.players.length > 7);
    renderBar();
    app.replaceChildren();
    update = SCREENS[s.phase]() || null;
    if (!samePhase) {
      scrollTo(0, 0);
      if (sheet.open && s.phase !== 'lobby' && sheet.kind === 'settings') sheet.close();
      ({ answer: () => { sfx.go(); buzz(60); }, reveal: sfx.end, vote: () => { sfx.go(); buzz(60); }, final: sfx.win })[s.phase]?.();
    }
  }
  update?.();
  // في الكشف المتتابع اللون لا يعدّ، فالخطوات قصيرة
  setClock(['reveal'].includes(s.phase) ? 0 : s.left, fresh);
  if (sheet.open && sheet.kind === 'settings') settings();
}
function renderBar() {
  bar.hidden = false;
  const inGame = !['lobby', 'final'].includes(S.phase);
  bar.replaceChildren(
    h('span.round', null, inGame ? `الجولة ${S.round} من ${S.cfg.rounds}` : ''),
    S.phase === 'count' ? h('span', { style: 'margin-inline-start:auto' }) : h('span.clock', { 'aria-hidden': 'true' }),
    h('button.menu', { type: 'button', onclick: menu, 'aria-label': 'القائمة' },
      (() => { const d = h('span'); d.innerHTML = '<svg width="26" height="20" viewBox="0 0 26 20" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" aria-hidden="true"><path d="M2 3h22M2 10h22M10 17h14"/></svg>'; d.style.display = 'grid'; return d; })()));
}
const next = (label, cls = '') => button(label, () => send('next', { at: S.phase + S.round }), cls);
const hostName = () => S.players.find((p) => p.host)?.name || 'المضيف';
const activeOnes = () => S.players.filter((p) => p.active);

/* شريط من أنهى: نفس الشكل للجميع ولا يكشف شيئاً */
function waitRow() {
  const el = h('div.wait');
  let had = '';
  return [el, () => {
    const sig = activeOnes().map((p) => p.id + p.done).join();
    if (sig === had) return; had = sig;
    el.replaceChildren(...activeOnes().map((p) => { const t = token(p); if (p.done) t.classList.add('in'); return t; }));
    el.setAttribute('aria-label', `أنهى ${activeOnes().filter((p) => p.done).length} من ${activeOnes().length}`);
    el.setAttribute('role', 'img');
  }];
}
const waitingFor = () => {
  const left = activeOnes().filter((p) => !p.done && p.id !== S.me.id).map((p) => p.name);
  return !left.length ? '' : left.length > 3 ? `ننتظر ${count(left.length, '', '', 'لاعبين', 'لاعباً')}.` : `ننتظر ${names(left)}.`;
};
const late = () => h('p.center', null, 'الجولة بدأت قبل أن تدخل، ستلعب من الجولة القادمة.');

const answerText = (a) => a ? h('span.what', { dir: 'auto', style: 'text-align:start' }, a) : h('span.what.none', null, 'لم يكتب شيئاً');
function peek() {
  if (!S.me.q) return null;
  let t;
  const q = S.me.q;
  const b = h('button.link.peek', { type: 'button', onclick: () => {
    b.textContent = q; clearTimeout(t); t = setTimeout(() => { b.textContent = 'ذكّرني بسؤالي'; }, 3000);
  } }, 'ذكّرني بسؤالي');
  return b;
}

const SCREENS = {
  lobby() {
    const people = h('ul.people'), title = h('h2', { style: 'font-size:28px' }), foot = h('div.foot'), sum = h('button.sum', { type: 'button', onclick: settings });
    app.append(
      h('div.code', null, h('div', null, h('p', null, 'رمز الغرفة'), h('b', null, S.code)),
        h('button.qr', { type: 'button', 'aria-label': 'كبّر رمز QR', onclick: () => {
          sheet.kind = 'qr';
          openSheet('صوّروا الرمز بالكاميرا', h('img', { src: `/qr/${S.code}`, alt: 'رمز QR للغرفة', style: 'width:100%;display:block' }), closeBtn('إغلاق'));
        } }, h('img', { src: `/qr/${S.code}`, alt: '' }))),
      button('أرسل الرابط لأصحابك', share, '.alt'),
      h('section.stack', null, title, people), sum, foot);
    let had = '';
    return () => {
      const n = S.players.length, c = S.cfg;
      title.textContent = n === 1 ? 'أنت وحدك حتى الآن' : `في الغرفة ${count(n, '', 'لاعبان', 'لاعبين', 'لاعباً')}`;
      const sig = JSON.stringify(S.players);
      if (sig !== had) {
        if (had && S.players.length > JSON.parse(had).length) sfx.pop();
        had = sig;
        people.replaceChildren(...S.players.map((p) => h('li.chip' + (p.on ? '' : '.off'), null, token(p), h('span', null, p.name),
          p.host && h('small', null, 'المضيف'), !p.on && h('small', null, 'انقطع'))));
      }
      const k = c.odd === 'x' ? 'عدد مفاجئ من المختلفين' : Math.min(+c.odd, S.cap) === 1 ? 'مختلف واحد' : Math.min(+c.odd, S.cap) === 2 ? 'مختلفان' : '3 مختلفين';
      sum.replaceChildren(h('span', null, `${k}، ${c.rounds > 10 ? c.rounds + ' جولة' : c.rounds + ' جولات'}، ${c.answer} ثانية للإجابة، صعوبة ${LABEL.level[c.level]}`), h('u', null, S.me.host ? 'عدّل' : 'عرض'));
      const on = S.players.filter((p) => p.on).length;
      foot.replaceChildren(S.me.host
        ? button(on < 3 ? `ينقصكم ${count(3 - on, 'لاعب', 'لاعبان', '', '')}` : 'ابدأ اللعب', () => send('next', { at: S.phase + S.round }), '', { disabled: on < 3 })
        : h('p.center', null, `بانتظار ${hostName()} ليبدأ اللعب`));
    };
  },

  count() {
    app.append(h('div.three', { 'aria-live': 'assertive' }, '3'), h('p.center', { style: 'font-size:20px' }, S.me.active ? 'سؤالك قادم، لا تدع أحداً يرى شاشتك' : ''), S.me.active ? '' : late());
  },

  answer() {
    const [row, paint] = waitRow();
    if (!S.me.active) { app.append(h('div.hush.stack', null, h('h1', null, 'يجيبون الآن'), late()), row); return paint; }
    const box = h('div.stack'), q = h('h1.q', null, S.me.q);
    app.append(q, box, h('div.push', null, row));
    let mode = '', text = '', sentZero = false;
    const rest = h('p');
    const submit = (v) => { if (v) { send('answer', { v }); buzz(20); } };
    const draw = () => {
      const m = S.me.answer !== null ? 'done' : 'edit';
      if (m === mode) return; mode = m;
      if (m === 'done') {
        const shown = S.type === 'p' ? P(S.me.answer).name : S.me.answer;
        box.replaceChildren(h('div.mine', { dir: 'auto' }, shown), rest,
          h('button.link', { type: 'button', style: 'align-self:start', onclick: () => send('edit') }, 'عدّلها'));
        return;
      }
      if (S.type === 'p') {
        box.replaceChildren(h('div.picks', null, activeOnes().map((p) => {
          const b = h('button.pick', { type: 'button', onclick: () => submit(p.id) }, token(p), p.name + (p.id === S.me.id ? ' (أنت)' : ''));
          return b;
        })));
        return;
      }
      let t;
      const input = h('input.field', { maxlength: '40', autocomplete: 'off', enterkeyhint: 'send', 'aria-label': 'إجابتك',
        placeholder: S.type === 'n' ? 'رقم فقط' : 'إجابة قصيرة', inputmode: S.type === 'n' ? 'numeric' : 'text',
        oninput: () => { text = input.value; clearTimeout(t); t = setTimeout(() => { if (S?.phase === 'answer' && S.me.answer === null) send('draft', { v: text }); }, 250); } });
      input.value = text;
      box.replaceChildren(h('form.stack', { onsubmit: (e) => {
        e.preventDefault(); clearTimeout(t);
        const v = input.value.trim();
        if (!v || (S.type === 'n' && !/[\d٠-٩]/.test(v))) { input.focus(); return toast(S.type === 'n' ? 'اكتب رقماً' : 'اكتب إجابة أولاً'); }
        submit(v);
      } }, input, button('أرسل', null, '', { type: 'submit' })));
      input.focus({ preventScroll: true });
      onZero = () => { if (!sentZero && S?.phase === 'answer' && S.me.answer === null) { sentZero = true; submit(input.value.trim()); } };
    };
    return () => { draw(); paint(); rest.textContent = `وصلت إجابتك. ${waitingFor()}`; };
  },

  reveal() {
    const title = h('h1.q.m'), list = h('ul.table', { hidden: true }), foot = h('div.foot');
    app.append(S.main ? h('div', null, h('p', null, 'سؤال المجموعة'), title) : title, list, foot);
    title.textContent = S.main || 'إجاباتكم';
    if (S.me.host) foot.append(next('اعرض كل الإجابات', '.alt.thin'));
    let n = 0;
    const add = (animate) => {
      while (n < S.answers.length) {
        const { id, a } = S.answers[n++], p = P(id);
        const row = h('div.row', null, token(p), h('span.who', null, p.name), answerText(a));
        if (animate) row.classList.add('new');
        list.append(h('li', null, row)); list.hidden = false;
        if (animate) { sfx.pop(); buzz(25); row.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' }); }
      }
    };
    let first = true;
    return () => { add(!first || S.answers.length === 1); first = false; };
  },

  discuss() {
    const foot = h('div.foot.clear.duet');
    app.append(
      h('div', null, h('p', null, S.main ? 'سؤال المجموعة' : 'الأسئلة سرية حتى ينتهي التصويت'), h('h1.q.m', null, S.main || 'من إجابته لا تشبهكم؟')),
      h('ul.table', null, S.answers.map(({ id, a }) => h('li', null, h('div.row', null, token(P(id)), h('span.who', null, P(id).name), answerText(a))))),
      h('p', null, `البداية عند ${P(S.starter).name}، ثم البقية بترتيب الجدول.`),
      peek() || '', foot);
    const b = button('', () => send('ready'));
    if (S.me.active) foot.append(b); else foot.append(late());
    if (S.me.host) foot.append(next('صوّتوا الآن', '.alt.thin'));
    return () => {
      const mine = S.players.find((p) => p.id === S.me.id)?.done;
      b.replaceChildren(mine ? 'ما زلت أفكر' : 'أنا جاهز', h('small', null, `${activeOnes().filter((p) => p.done).length} من ${activeOnes().length}`));
      b.classList.toggle('alt', !!mine);
    };
  },

  vote() {
    const [row, paint] = waitRow();
    if (!S.me.active) { app.append(h('div.hush.stack', null, h('h1', null, 'يصوّتون الآن'), late()), row); return paint; }
    const { min, max } = S.rule, surprise = min !== max;
    let chosen = [], nobody = false, mode = '';
    const head = h('div'), list = h('ul.table'), foot = h('div.foot.clear');
    app.append(head, list, h('div', null, row), foot);
    head.append(h('h1.q.m', null, surprise ? 'من سؤاله مختلف؟' : max === 1 ? 'من سؤاله مختلف؟' : `اختر ${count(max, '', 'شخصين', 'أشخاص', '')} سؤالهم مختلف`),
      h('p', null, surprise ? `قد لا يكون هناك أحد، والأقصى ${max}. الاتهام الخاطئ يخصم نقطة.` : S.main || ''));
    const others = S.answers.filter((x) => x.id !== S.me.id);
    const rows = others.map(({ id, a }) => {
      const b = h('button.row', { type: 'button', onclick: () => {
        nobody = false;
        if (chosen.includes(id)) chosen = chosen.filter((x) => x !== id);
        else if (max === 1) chosen = [id];
        else if (chosen.length < max) chosen.push(id);
        else return toast(`الأقصى ${max}`);
        draw(true);
      } }, token(P(id)), h('span.who', null, P(id).name), answerText(a));
      b.pid = id; return b;
    });
    list.append(...rows.map((r) => h('li', null, r)));
    const none = h('button.row', { type: 'button', onclick: () => { nobody = !nobody; chosen = []; draw(true); } }, h('span.what', null, 'لا أحد، السؤال واحد للجميع'));
    if (surprise) list.append(h('li', null, none));
    const draw = (force) => {
      const m = S.me.vote ? 'done' : 'edit';
      if (m === mode && !force) return; mode = m;
      if (force) m === 'done' && (mode = 'edit');
      rows.forEach((r) => press(r, chosen.includes(r.pid))); press(none, nobody);
      const sent = S.me.vote && !force;
      const ok = nobody || (chosen.length >= Math.max(1, min));
      foot.replaceChildren(sent ? h('p.center', null, 'وصل صوتك. يمكنك تغييره حتى يصوّت الجميع.')
        : button(nobody ? 'صوّت: لا أحد' : chosen.length ? `أشكّ في ${names(chosen.map((x) => P(x).name))}` : 'اختر أولاً', () => { send('vote', { v: chosen }); buzz(20); mode = ''; }, '', { disabled: !ok }));
    };
    return () => { draw(); paint(); };
  },

  result() {
    const used = store.get('used', []);
    if (S.pair && !used.includes(S.pair)) store.set('used', [...used, S.pair].slice(-180));
    const r = S.result, odds = r.odds.map(P), caught = new Set(r.caught);
    const foot = h('div.foot');
    const full = () => {
      const got = odds.filter((p) => caught.has(p.id)), fled = odds.filter((p) => !caught.has(p.id));
      const title = !odds.length ? 'لم يكن بينكم مختلف' : !fled.length ? `كشفتم ${names(got.map((p) => p.name))}` : !got.length ? `لم تكشفوا ${names(fled.map((p) => p.name))}` : `كشفتم ${names(got.map((p) => p.name))} ونجا ${names(fled.map((p) => p.name))}`;
      const marks = odds.map((p) => {
        const t = token(p, odds.length > 2 ? 'm' : 'l'); setTimeout(() => t.firstChild.classList.add('odd'), 350);
        const v = r.against[p.id] || 0;
        return h('figure', null, t, h('figcaption', null, p.name, h('small', null, v ? `شكّ فيه ${count(v, 'لاعب واحد', 'لاعبان', 'لاعبين', 'لاعباً')}` : 'لم يشكّ فيه أحد')));
      });
      const ranking = S.players.filter((p) => p.active).sort((a, b) => b.score - a.score);
      app.replaceChildren(h('h1.q.center', null, title), odds.length ? h('div.odds', null, marks) : '',
        h('div.duo', null, h('div', null, h('p', null, odds.length ? 'سؤال المجموعة' : 'سؤال الجميع'), h('strong', null, S.main)),
          odds.length ? h('div', null, h('p', null, 'السؤال المختلف'), h('strong', null, S.alt)) : ''),
        h('ul.table', null, ranking.map((p) => {
          const v = r.votes[p.id], g = r.gain[p.id] || 0;
          return h('li', null, h('div.row', null, token(p, '', r.odds.includes(p.id)),
            h('span.votes', null, h('b', null, p.name), !v ? 'لم يصوّت' : v.length ? `شكّ في ${names(v.map((x) => P(x).name))}` : 'قال: لا أحد'),
            h('span.gain' + (g ? '.up' : ''), null, g ? `+${g}` : '0'), h('span.total', { 'aria-label': `المجموع ${p.score}` }, String(p.score))));
        })), foot);
      const mine = r.gain[S.me.id];
      if (mine) sfx.win(); else sfx.lose();
      buzz([40, 60, 120]);
      update = paint; paint();
    };
    const paint = () => foot.replaceChildren(S.me.host ? next(S.last ? 'أعلن الفائز' : 'الجولة التالية') : h('p.center', null, `بانتظار ${hostName()}`));
    if (calm.matches || S.seen) return full(), paint;
    const key = screenKey;
    app.append(h('div.hush', null, h('h1.q', null, S.cfg.odd === 'x' ? 'هل كان بينكم مختلف؟' : 'السؤال المختلف كان عند…')));
    setTimeout(() => { if (screenKey === key) full(); }, 1900);
    return null;
  },

  final() {
    const rank = [...S.players].sort((a, b) => b.score - a.score), top = rank[0]?.score || 0;
    const winners = rank.filter((p) => p.score === top);
    const f = S.final, who = (x) => names(x.ids.map((id) => P(id).name));
    const foot = h('div.foot');
    app.append(h('div.center.stack', null, h('p', { style: 'font-size:20px' }, winners.length > 1 ? 'تعادل على المركز الأول' : 'الفائز'), h('h1.champ', null, names(winners.map((p) => p.name)))),
      h('ul.table', null, rank.map((p) => h('li', null, h('div.row', null, token(p), h('span.votes', null, h('b', null, p.name)), h('span.total', null, String(p.score)))))),
      f?.hits ? h('div.award', null, h('b', null, `أدقّ عين: ${who(f.hits)}`), `كشف المختلف ${count(f.hits.n, 'مرة واحدة', 'مرتين', 'مرات', 'مرة')}`) : '',
      f?.escapes ? h('div.award', null, h('b', null, `أفضل ممثل: ${who(f.escapes)}`), `كان المختلف وأفلت ${count(f.escapes.n, 'مرة واحدة', 'مرتين', 'مرات', 'مرة')}`) : '',
      f?.framed ? h('div.award', null, h('b', null, `المتهم البريء: ${who(f.framed)}`), `شكّوا فيه ظلماً ${count(f.framed.n, 'مرة واحدة', 'مرتين', 'مرات', 'مرة')}`) : '',
      foot);
    return () => foot.replaceChildren(S.me.host ? next('العبوا مرة أخرى') : h('p.center', null, `بانتظار ${hostName()} للعبة جديدة`));
  },
};

/* ---------- البداية ---------- */
const at = pathCode();
if (session && at && at !== session.code) { session = null; store.set('session', null); }
if (!session) home();
connect();
})();
