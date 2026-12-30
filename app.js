'use strict';
(() => {
const $ = (id) => document.getElementById(id);
const app = $('app'), bar = $('bar'), sheet = $('sheet'), drain = $('drain');
const TOPICS = JSON.parse(document.body.dataset.cats);
const GAMES = {
  quiz: { name: 'سؤالك غير', tone: 'sun', line: 'كلكم تجيبون عن السؤال نفسه، إلا واحداً سؤاله مختلف ولا يدري.' },
  salfa: { name: 'برا السالفة', tone: 'rose', line: 'كلكم تعرفون الكلمة، إلا واحداً يمثّل أنه يعرفها.' },
};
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
/* لكل لعبة علامتها: «سؤالك غير» ؟ تنقلب ? ، و«برا السالفة» فقاعة كلام تفرغ */
function mark(odd, game = S?.game) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 100 100');
  s.setAttribute('class', odd ? 'mark odd' : 'mark');
  s.setAttribute('aria-hidden', 'true');
  const g = document.createElementNS(NS, 'g');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', 'M27 34a23 23 0 1 1 34 20c-7 4-11 8-11 17');
  if (game === 'salfa') {
    s.classList.add('bub');
    p.setAttribute('d', 'M50 12c24 0 42 14 42 34S74 80 50 80c-4 0-8-.4-12-1.2L15 92l6-21C12 65 8 56 8 46c0-20 18-34 42-34z');
    g.append(p); s.append(g);
    return s;
  }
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
let ws, tries = 0, S = null, Local = null, onOpen = null, retry, busy = false;
let session = store.get('session', null);
const pathCode = () => location.pathname.match(/^\/(\d{4})$/)?.[1];

function send(t, data) {
  if (Local) return Local.send(t, data || {});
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
    if (!Local && (S || onOpen)) $('net').hidden = false;
    retry = setTimeout(connect, Math.min(6000, 400 * 2 ** tries++));
  };
}
let pongTimer;
function check() {
  if (!ws || ws.readyState > 1) return connect();
  if (ws.readyState !== 1) return;
  ws.send('{"t":"ping"}');
  clearTimeout(pongTimer);
  pongTimer = setTimeout(connect, 5000);
}
setInterval(() => { if (!document.hidden) check(); }, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !replaced) { check(); awake(); } });
addEventListener('online', () => { if (!replaced) connect(); });

let replaced = false;
function receive(m) {
  if (Local && m.t !== 'pong') return;
  switch (m.t) {
    case 'pong': clearTimeout(pongTimer); break;
    case 'joined':
      busy = false;
      session = { code: m.code, token: m.token }; store.set('session', session);
      history.replaceState(null, '', '/' + m.code);
      break;
    case 'state': show(m); break;
    case 'error': busy = false; toast(m.m); break;
    case 'lost': {
      const was = S; forget();
      if (was) toast('انتهت هذه الغرفة، افتحوا غرفة جديدة');
      if (was) history.replaceState(null, '', '/');
      route(); break;
    }
    case 'kicked': forget(); history.replaceState(null, '', '/'); route(); toast('أخرجك المضيف من الغرفة'); break;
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
    else if (sec <= 5 && sec > 0 && ['answer', 'vote', 'ask', 'guess'].includes(S?.phase)) sfx.tick();
  }
  if (ms <= 0 && onZero) { const f = onZero; onZero = null; f(); }
}

const USED = { quiz: 'used', salfa: 'usedWords' };

/* ---------- الشاشات الأولى ---------- */
function tone(name, color) {
  document.body.dataset.tone = name;
  document.querySelector('meta[name=theme-color]').content = color || getComputedStyle(document.body).getPropertyValue('--bg').trim();
}
function blank(t) {
  app.className = '';
  S = null; screenKey = ''; bar.hidden = true; stopClock(); tone(t);
}
function goTo(path) { history.pushState(null, '', path); route(); }
function route() {
  const code = pathCode(), game = location.pathname.slice(1);
  if (code) joinPage(code);
  else if (GAMES[game]) home(game);
  else picker();
}
addEventListener('popstate', () => {
  if (S || Local) {   // زر الرجوع أثناء اللعب يفتح القائمة بدل أن يخرجك
    history.pushState(null, '', S?.code ? '/' + S.code : '/salfa');
    if (S && !Local?.setup) return menu();
    Local = null;
    history.replaceState(null, '', '/salfa');
  }
  route();
});

const digits = (c) => String(c).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim();
function enter(name, t, data) {
  const n = name.value.trim();
  if (!n) { name.focus(); return toast('اكتب اسمك أولاً'); }
  if (busy) return;
  busy = true; store.set('name', n);
  const go = () => send(t, { name: n, ...data });
  if (!go()) {
    onOpen = go; $('net').textContent = 'السيرفر يستيقظ، لحظات…'; $('net').hidden = false;
    setTimeout(() => { $('net').textContent = 'انقطع الاتصال، نعيد المحاولة…'; }, 60000);
  }
}
const nameField = (hint) => {
  const f = h('input.field', { id: 'name', maxlength: '14', placeholder: 'اسمك', autocomplete: 'nickname', enterkeyhint: hint, 'aria-label': 'اسمك' });
  f.value = store.get('name', '');
  return f;
};

/* رسمة كل لعبة. اللمس يبدّل من هو المختلف */
function crowdArt(n = 15) {
  const crowd = h('div.crowd', { 'aria-hidden': 'true' });
  const odd = Math.floor(Math.random() * Math.min(n, 10));
  for (let i = 0; i < n; i++) crowd.append(h('span', null, mark(false, 'quiz')));
  setTimeout(() => crowd.children[odd]?.firstChild.classList.add('odd'), 600);
  return crowd;
}
function bubbleArt() {
  const el = h('div.talk', { 'aria-hidden': 'true' });
  el.innerHTML = `<svg viewBox="0 0 320 190"><path class="say" d="M150 8c78 0 138 32 138 78s-60 78-138 78c-12 0-24-.8-35-2.3L62 184l10-34C34 136 12 113 12 86 12 40 72 8 150 8z"/>${
    [[78, 72], [126, 52], [178, 54], [226, 76], [104, 112], [156, 104], [206, 118]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="17"/>`).join('')}</svg>`;
  const heads = [...el.querySelectorAll('circle')], out = heads[Math.floor(Math.random() * heads.length)];
  setTimeout(() => {
    out.classList.add('out');
    out.style.transform = `translate(${296 - out.getAttribute('cx')}px, ${166 - out.getAttribute('cy')}px)`;
  }, 600);
  return el;
}
const ART = { quiz: crowdArt, salfa: bubbleArt };

function picker() {
  blank('sun');
  app.className = 'pick-game';
  const num = h('input.field', { inputmode: 'numeric', maxlength: '4', placeholder: 'رمز الغرفة', autocomplete: 'off', 'aria-label': 'رمز الغرفة', enterkeyhint: 'go' });
  app.replaceChildren(h('h1.sr', null, 'اختر اللعبة'),
    ...Object.entries(GAMES).map(([k, g]) => h('button.game.' + k, { type: 'button', 'data-tone': g.tone, onclick: () => { sfx.go(); goTo('/' + k); } },
      k === 'quiz' ? crowdArt(10) : bubbleArt(), h('strong', null, g.name), h('span', null, g.line))),
    h('form.or', { onsubmit: (e) => {
      e.preventDefault();
      const c = digits(num.value);
      if (!/^\d{4}$/.test(c)) { num.focus(); return toast('رمز الغرفة أربعة أرقام'); }
      goTo('/' + c);
    } }, num, button('ادخل غرفة', null, '', { type: 'submit' })));
}
function home(game) {
  const g = GAMES[game];
  blank(g.tone);
  const name = nameField('done');
  app.replaceChildren(ART[game](),
    h('div', null, h('h1.name-logo', null, g.name), h('p', null, g.line)),
    h('form.stack.push', { onsubmit: (e) => { e.preventDefault(); name.blur(); } }, name,
      button(game === 'salfa' ? 'افتح غرفة، وكل واحد من هاتفه' : 'افتح غرفة جديدة', () => enter(name, 'create', { game, used: store.get(USED[game], []) })),
      game === 'salfa' && button('العبوا على هاتف واحد', () => startLocal(), '.alt')),
    h('div.links', null,
      h('button.link', { type: 'button', onclick: () => rules(game) }, 'كيف تُلعب؟'),
      h('button.link', { type: 'button', onclick: () => goTo('/') }, 'لعبة أخرى')));
}
function joinPage(code) {
  blank('sun');
  const name = nameField('go');
  app.replaceChildren(crowdArt(),
    h('div', null, h('p', { style: 'font-size:20px' }, 'أنت مدعو إلى الغرفة'), h('h1.name-logo.num', null, code)),
    h('form.stack.push', { onsubmit: (e) => { e.preventDefault(); enter(name, 'join', { code }); } }, name,
      button('ادخل الغرفة', null, '', { type: 'submit' })),
    h('button.link', { type: 'button', onclick: () => goTo('/') }, 'لست من هذه الغرفة؟ ابدأ من جديد'));
}

/* ---------- هاتف واحد يدور على اللاعبين ---------- */
/* نفس قواعد السيرفر تعمل هنا داخل الهاتف، فلا تحتاج إلى إنترنت بعد فتح الصفحة */
let localReady;
function loadLocal() {
  localReady ??= new Promise((ok, no) => {
    const v = document.querySelector('script[src*="app.js"]').src.split('v=')[1];
    document.head.append(h('script', { src: '/local.js?v=' + v, onload: ok, onerror: () => { localReady = null; no(); } }));
  });
  return localReady;
}
async function startLocal() {
  try { await loadLocal(); } catch { return toast('تعذّر التحميل، تأكد من الاتصال'); }
  const room = new SG.Room('', () => Local && !Local.quiet && Local.paint(), SG.games, 'salfa');
  room.local = true;
  room.configure(store.get('localCfg', {}));
  for (const id of store.get(USED.salfa, [])) room.used.add(id);
  history.pushState(null, '', '/salfa');
  Local = {
    room, setup: true, holder: null, quiet: false,
    names: store.get('localNames', [store.get('name', ''), '', '']),
    /* على من الدور ليمسك الهاتف؟ لا أحد في الشاشات المشتركة */
    turn() {
      const { phase, r, active } = room;
      if (phase === 'deal') return active.find((p) => !r.ready.has(p.id));
      if (phase === 'vote') return active.find((p) => !(p.id in r.votes));
      if (phase === 'guess') return active.find((p) => r.caught.includes(p.id) && !(p.id in r.guesses));
      return null;
    },
    paint() {
      if (Local.setup) return setupPage();
      if (Local.phase !== room.phase) { Local.phase = room.phase; Local.holder = null; }   // كل مرحلة تبدأ بتسليم الهاتف
      const t = Local.turn();
      if (t && Local.holder !== t.id) return passPage(t);
      const asker = room.phase === 'ask' && room.byId(room.r.turns[room.r.turn].from);
      const me = t || asker || room.players[0];
      const view = room.view(me);
      view.local = true; view.me.host = true;
      show(view);
    },
    send(kind, d) {
      const me = S && room.byId(S.me.id), host = room.players[0];
      Local.quiet = true;
      let err = null;
      if (kind === 'cfg') { room.configure(d.v); store.set('localCfg', room.cfg); }
      else if (kind === 'next') { if (d.at === room.at) err = room.next(); }
      else if (kind === 'finish') room.finish();
      else if (kind === 'more') room.act(host, 'more');
      else if (kind !== 'leave') room.act(me, kind, d.v);
      Local.quiet = false;
      if (err) toast(err);
      if (room.phase === 'lobby') Local.setup = true;
      if (kind === 'leave') return true;
      Local.paint();
      return true;
    },
  };
  setupPage();
}
setInterval(() => { if (Local && !Local.setup) Local.room.tick(Date.now()); }, 250);
function quitLocal() { Local = null; forget(); history.replaceState(null, '', '/salfa'); route(); }

function setupPage() {
  const { room, names: list } = Local;
  const filled = () => list.map((n) => n.trim()).filter(Boolean);
  if (screenKey !== 'setup') {
    blank('rose'); screenKey = 'setup';
    const box = h('div.stack'), foot = h('div.foot'), sum = h('button.sum', { type: 'button', onclick: settings });
    const draw = (focus) => {
      box.replaceChildren(...list.map((n, i) => {
        const f = h('input.field', { maxlength: '14', placeholder: `اللاعب ${i + 1}`, 'aria-label': `اسم اللاعب ${i + 1}`, enterkeyhint: 'next', autocomplete: 'off',
          oninput: () => { list[i] = f.value; refresh(); },
          onkeydown: (e) => { if (e.key !== 'Enter') return; e.preventDefault(); if (box.children[i + 1]?.querySelector('input')) box.children[i + 1].querySelector('input').focus(); else add(); } });
        f.value = n;
        return h('div.or', null, f, list.length > 3 && h('button.x', { type: 'button', 'aria-label': `احذف اللاعب ${i + 1}`, onclick: () => { list.splice(i, 1); draw(); refresh(); } }, '×'));
      }));
      if (focus !== undefined) box.children[focus]?.querySelector('input').focus();
    };
    const add = () => { if (list.length < 16) { list.push(''); draw(list.length - 1); refresh(); } };
    const refresh = () => {
      const got = filled(), twice = new Set(got).size !== got.length;
      S = { local: true, game: 'salfa', phase: 'lobby', cfg: room.cfg, cap: SG.oddCap(got.length), me: { host: true }, players: got.map((name, i) => ({ id: name, name, color: i })) };
      sum.replaceChildren(h('span', null, summary()), h('u', null, 'عدّل'));
      foot.replaceChildren(button(twice ? 'يوجد اسمان متشابهان' : got.length < 3 ? `ينقصكم ${count(3 - got.length, 'لاعب', 'لاعبان', 'لاعبين', '')}` : 'ابدأ اللعب', () => {
        store.set('localNames', list.filter((n) => n.trim()));
        const keep = new Map(room.players.map((p) => [p.name, p]));
        room.players = [];
        for (const n of got) { const { player } = room.add(n); if (player && keep.has(n)) player.color = keep.get(n).color; }
        Local.setup = false; Local.holder = null; S = null;
        send('next', { at: room.at });
      }, '', { disabled: twice || got.length < 3 }));
    };
    Local.refresh = refresh;
    app.replaceChildren(h('div', null, h('h1.q', null, 'من سيلعب؟'), h('p', null, 'يدور الهاتف عليكم، وكل واحد يرى بطاقته وحده.')),
      box, h('button.link', { type: 'button', onclick: add }, 'أضف لاعباً'), sum,
      h('button.link', { type: 'button', onclick: quitLocal }, 'ارجع'), foot);
    draw(); refresh();
  } else Local.refresh();
  if (sheet.open && sheet.kind === 'settings') settings();
}
function passPage(p) {
  S = Local.room.view(p); S.local = true; S.me.host = true;
  screenKey = 'pass' + p.id; update = null;
  stopClock(); tone('fire'); app.className = ''; renderBar();
  const why = { deal: 'ليرى بطاقته', vote: 'ليصوّت سراً', guess: 'ليخمّن الكلمة' }[S.phase];
  app.replaceChildren(h('div.hush.stack.pass', null, h('p', null, S.phase === 'guess' && !S.early ? 'انكشف! أعطوا الهاتف إلى' : 'أعطِ الهاتف إلى'), token(p, 'l'), h('h1.champ', null, p.name), h('p', null, why)),
    h('div.foot', { style: '--foot:transparent' }, button(`أنا ${p.name}`, () => { Local.holder = p.id; sfx.pop(); Local.paint(); })));
  scrollTo(0, 0);
}

/* ---------- النوافذ ---------- */
function openSheet(title, ...body) {
  sheet.replaceChildren(h('h2', { id: 'sheet-title' }, title), ...body.flat().filter(Boolean));
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener('close', () => { sheet.kind = ''; });
const closeBtn = (label = 'تم') => button(label, () => sheet.close());

function rules(game = S?.game) {
  sheet.kind = 'rules';
  if (game === 'salfa') return openSheet('كيف تُلعب؟',
    h('ol.rules', null,
      h('li', null, 'يرى كل لاعب بطاقته وحده. الكل عنده الكلمة نفسها، وبرا السالفة يعرف نوعها فقط.'),
      h('li', null, 'تختار اللعبة من يسأل من. اسأل سؤالاً يكشف من لا يعرف، ولا يفضح الكلمة. كل لاعب يسأل مرة ويُسأل مرة في كل دورة.'),
      h('li', null, 'ناقشوا، ثم صوّتوا سراً. ينكشف برا السالفة إذا شكّ فيه نصف الباقين أو أكثر.'),
      h('li', null, 'من ينكشف له فرصة أخيرة: يختار الكلمة من ثمانية خيارات متقاربة.')),
    h('h2', { style: 'font-size:26px' }, 'النقاط'),
    h('ul.rules', null,
      h('li', null, 'كشفت برا السالفة: نقطتان. إذا كانوا أكثر من واحد: نقطة عن كل واحد.'),
      h('li', null, 'انكشفوا كلهم ولم يعرفوا الكلمة: نقطة إضافية للبقية.'),
      h('li', null, 'أنت برا السالفة وأفلتّ: 3 نقاط، و5 إذا لم يشكّ فيك أحد.'),
      h('li', null, 'انكشفت ثم عرفت الكلمة: نقطتان.'),
      h('li', null, 'عرفت الكلمة قبل التصويت؟ افتح «بطاقتي» وخمّن: 4 نقاط إن أصبت، ونقطتان لكل واحد من البقية إن أخطأت. متاح إذا كان برا السالفة واحداً ويعرف ذلك.')),
    closeBtn('فهمت'));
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

const summary = () => {
  const c = S.cfg, k = Math.min(+c.odd || 0, S.cap);
  const rounds = c.rounds > 10 ? c.rounds + ' جولة' : c.rounds + ' جولات';
  if (S.game === 'salfa') {
    const who = c.odd === 'x' ? 'عدد مفاجئ برا السالفة' : k === 1 ? 'واحد برا السالفة' : k === 2 ? 'اثنان برا السالفة' : '3 برا السالفة';
    return `${who}${c.blind ? ' ولا يدري' : ''}، ${rounds}، ${count(c.laps, 'دورة أسئلة', 'دورتا أسئلة', 'دورات أسئلة', '')}، صعوبة ${LABEL.level[c.level]}`;
  }
  const who = c.odd === 'x' ? 'عدد مفاجئ من المختلفين' : k === 1 ? 'مختلف واحد' : k === 2 ? 'مختلفان' : '3 مختلفين';
  return `${who}، ${rounds}، ${c.answer} ثانية للإجابة، صعوبة ${LABEL.level[c.level]}`;
};
const LABEL = {
  odd: { 1: '1', 2: '2', 3: '3', x: 'مفاجأة' },
  level: { up: 'تصاعدية', 1: 'سهلة', 2: 'متوسطة', 3: 'صعبة' },
  reveal: { one: 'واحدة واحدة', all: 'كلها معاً' },
  talk: { 0: 'تلقائي', 30: '30 ثانية', 60: 'دقيقة', 120: 'دقيقتان', 180: '3 دقائق', 300: '5 دقائق', '-1': 'بلا وقت' },
  fog: { false: 'قبل النقاش', true: 'بعد التصويت' },
};
function settings() {
  sheet.kind = 'settings';
  const c = S.cfg, host = S.me.host, top = sheet.scrollTop, salfa = S.game === 'salfa', all = Object.keys(TOPICS[S.game]);
  const seg = (key, legend, opts, label, note) => h('fieldset.set', { disabled: !host }, h('legend', null, legend),
    h('div.seg', null, opts.map((o) => {
      const b = h('button', { type: 'button', onclick: () => send('cfg', { v: { [key]: o } }) }, label(o));
      press(b, c[key] === o); return b;
    })), note && h('p', null, note));
  const n = S.players.length;
  const oddNote = c.odd === 'x' ? 'العدد يتغير كل جولة ولا يعلنه أحد، وقد لا يكون هناك أحد أصلاً.'
    : +c.odd > S.cap ? `عددكم الآن ${n}، لذلك سيكون العدد ${S.cap} حتى ينضم آخرون.`
    : 'المناسب: واحد حتى 6 لاعبين، اثنان من 7 إلى 9، ثلاثة من 10 فأكثر.';
  const cats = h('fieldset.set', { disabled: !host }, h('legend', null, salfa ? 'أنواع الكلمات' : 'أنواع الأسئلة'),
    h('div.seg', null, [
      (() => { const b = h('button', { type: 'button', onclick: () => send('cfg', { v: { cats: all } }) }, 'الكل'); press(b, c.cats.length === all.length); return b; })(),
      ...Object.entries(TOPICS[S.game]).map(([k, label]) => {
        const every = c.cats.length === all.length, on = !every && c.cats.includes(k);
        const b = h('button', { type: 'button', onclick: () => {
          // من «الكل» تبدأ باختيار نوع واحد ثم تضيف، وإذا أزلت الأخير رجعت إلى «الكل»
          const next = every ? [k] : on ? c.cats.filter((x) => x !== k) : [...c.cats, k];
          send('cfg', { v: { cats: next.length ? next : all } });
        } }, label);
        press(b, on); return b;
      })]),
    h('p', null, c.cats.length === all.length ? 'اضغط نوعاً لتلعبوا به وحده، ثم أضف إليه ما تريد.' : `اخترتم ${c.cats.length} من ${all.length}.`));
  openSheet('إعدادات اللعبة',
    ...(salfa ? [
      seg('odd', 'كم شخصاً برا السالفة؟', ['1', '2', '3', 'x'], (o) => LABEL.odd[o], oddNote),
      cats,
      seg('level', 'صعوبة الكلمات', ['up', '1', '2', '3'], (o) => LABEL.level[o]),
      seg('blind', 'هل يعرف أنه برا السالفة؟', [false, true], (o) => (o ? 'لا يدري' : 'يعرف'), c.blind ? 'يأخذ كلمة قريبة من كلمتكم ويظن أنه معكم. لا تقولوا الكلمة أثناء النقاش.' : 'الطريقة المعروفة: تظهر له «أنت برا السالفة».'),
      !c.blind && seg('hint', 'هل يعرف نوع الكلمة؟', [true, false], (o) => (o ? 'نعم' : 'لا، أصعب')),
      seg('laps', 'دورات الأسئلة', [1, 2, 3], String, 'في كل دورة يسأل كل لاعب مرة ويُسأل مرة.'),
      seg('turn', 'وقت كل سؤال بالثواني', [30, 45, 60, 90, -1], (o) => (o === -1 ? 'بلا وقت' : String(o))),
      seg('talk', 'وقت النقاش', [30, 60, 120, 180, -1], (o) => LABEL.talk[o]),
      seg('rounds', 'عدد الجولات', [3, 5, 7, 10, 15], String),
    ].filter(Boolean) : [
      seg('odd', 'كم شخصاً سؤاله مختلف؟', ['1', '2', '3', 'x'], (o) => LABEL.odd[o], oddNote),
      seg('answer', 'وقت الإجابة بالثواني', [10, 15, 20, 30, 45], String),
      seg('talk', 'وقت النقاش', [0, 60, 120, 180, 300, -1], (o) => LABEL.talk[o], c.talk === 0 ? '20 ثانية لكل لاعب، ويمكنكم إنهاؤه قبل ذلك.' : null),
      seg('rounds', 'عدد الجولات', [3, 5, 7, 10, 15], String),
      seg('level', 'صعوبة الأسئلة', ['up', '1', '2', '3'], (o) => LABEL.level[o], 'كلما زادت الصعوبة تقاربت إجابات السؤالين وصعب كشف المختلف.'),
      seg('reveal', 'ظهور الإجابات', ['one', 'all'], (o) => LABEL.reveal[o]),
      seg('fog', 'سؤال المجموعة يظهر', [false, true], (o) => LABEL.fog[o], c.fog ? 'أصعب: حتى المختلف لا يعرف أنه هو. لا تقولوا أسئلتكم أثناء النقاش.' : null),
      cats,
    ]),
    closeBtn());
  sheet.scrollTop = top;
}
function menu() {
  sheet.kind = 'menu';
  const others = S.players.filter((p) => p.id !== S.me.id);
  openSheet(S.local ? 'القائمة' : `الغرفة ${S.code}`, h('div.stack', null,
    button(muted ? 'شغّل الصوت' : 'أطفئ الصوت', () => { muted = !muted; store.set('muted', muted); menu(); }, '.alt.thin', { style: 'background:var(--soft)' }),
    button('كيف تُلعب؟', () => rules(), '.alt.thin', { style: 'background:var(--soft)' }),
    !S.local && button('ادعُ لاعباً', share, '.alt.thin', { style: 'background:var(--soft)' }),
    !S.local && S.me.host && others.length > 0 && h('div', null, h('b', null, 'إخراج لاعب'),
      others.map((p) => {
        const b = h('button.link', { type: 'button', onclick: () => {
          if (!b.sure) { b.sure = true; b.textContent = 'اضغط للتأكيد'; return; }
          send('kick', { id: p.id }); sheet.close();
        } }, 'أخرجه');
        return h('div.kick', null, p.name, b);
      })),
    S.me.host && !['lobby', 'final'].includes(S.phase) && confirmBtn('أنهِ اللعبة وأعلن الفائز', () => send('finish')),
    S.local ? confirmBtn('أنهِ وارجع إلى البداية', quitLocal)
      : confirmBtn('غادر الغرفة', () => { send('leave'); forget(); history.replaceState(null, '', '/'); route(); }),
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
    try { await navigator.share({ title: GAMES[S.game].name, text: `ادخل غرفتنا ${S.code}`, url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('نُسخ الرابط'); } catch { toast(url); }
}

/* ---------- عرض الحالة ---------- */
let screenKey = '', update = null;
const P = (id) => S.players.find((p) => p.id === id) || { id, name: 'غادر', color: 14 };
const TONES = {
  quiz: { lobby: 'sun', count: 'sky', answer: 'sky', reveal: 'rose', discuss: 'rose', vote: 'fire', result: 'mint', final: 'sun' },
  salfa: { lobby: 'rose', deal: 'sky', ask: 'sun', discuss: 'rose', vote: 'fire', guess: 'sky', result: 'mint', final: 'rose' },
};

function show(s) {
  S = s;
  if (['lobby', 'final'].includes(s.phase) === false) awake();
  const key = `${s.at}|${s.me.active}${s.me.host && s.phase !== 'answer' && s.phase !== 'vote'}${s.local ? s.me.id : ''}`;
  const fresh = key !== screenKey;
  if (fresh) {
    const samePhase = screenKey.startsWith(s.at + '|');
    screenKey = key; onZero = null;
    tone(TONES[s.game][s.phase]);
    app.className = s.players.length > 7 ? 'dense' : '';
    renderBar();
    app.replaceChildren();
    update = (SCREENS[s.game + '_' + s.phase] || SCREENS[s.phase])() || null;
    if (!samePhase) {
      scrollTo(0, 0);
      if (sheet.open && ((s.phase !== 'lobby' && sheet.kind === 'settings') || (sheet.kind === 'card' && !['ask', 'discuss'].includes(s.phase)))) sheet.close();
      ({ answer: () => { sfx.go(); buzz(60); }, reveal: sfx.end, vote: () => { sfx.go(); buzz(60); }, final: sfx.win,
        deal: () => { sfx.go(); buzz(60); }, ask: () => { sfx.pop(); if (!s.local && [s.turn.from, s.turn.to].includes(s.me.id)) buzz([60, 60, 60]); }, guess: sfx.end })[s.phase]?.();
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
const next = (label, cls = '') => button(label, () => send('next', { at: S.at }), cls);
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

/* بطاقة «برا السالفة»: نفس الشكل للجميع، فلا يعرف من يلمح شاشتك أي بطاقة معك */
const cardFace = (c) => h('div.face', null,
  c.out ? [h('p', null, c.cat ? `النوع: ${c.cat}` : 'لا أحد سيخبرك بالنوع'), h('strong', null, 'أنت برا السالفة'), h('p', null, 'مثّل أنك تعرف، والتقط الكلمة من كلامهم.')]
    : [h('p', null, `النوع: ${c.cat}`), h('strong', { dir: 'auto' }, c.word), h('p', null, 'لا تفضحها في سؤالك ولا في جوابك.')]);
function myCard() {
  const c = S.me.card;
  sheet.kind = 'card';
  openSheet('بطاقتي', cardFace(c),
    c.early && confirmBtn('عرفت الكلمة، أخمّن الآن', () => send('early')),
    closeBtn('أخفِها'));
}
const cardLink = () => S.me.card && !S.local ? h('button.link', { type: 'button', onclick: myCard }, 'بطاقتي') : '';

const SCREENS = {
  salfa_deal() {
    if (!S.me.active) { app.append(h('div.hush.stack', null, h('h1', null, 'يقرؤون بطاقاتهم'), late())); return null; }
    const [row, paint] = waitRow();
    const foot = h('div.foot.clear'), slot = h('div.card-slot');
    let seen = false, open = false;
    const flip = () => { open = !open; seen = seen || open; draw(); if (open) buzz(20); };
    const draw = () => {
      slot.replaceChildren(h('button.card' + (open ? '.open' : ''), { type: 'button', onclick: flip, 'aria-label': open ? 'أخفِ البطاقة' : 'اكشف البطاقة' },
        open ? cardFace(S.me.card) : h('div.back', null, mark(false), h('b', null, seen ? 'اضغط لتراها مرة أخرى' : 'اضغط لترى بطاقتك'))));
      const done = activeOnes().find((p) => p.id === S.me.id)?.done;
      foot.replaceChildren(done ? h('p.center', null, `${waitingFor()} يمكنك أن تراجع بطاقتك.`)
        : button(S.local ? 'حفظتها، أخفِها' : 'حفظتها', () => { open = false; if (!S.local) draw(); send('ready'); }, '', { disabled: !seen }));
    };
    app.append(h('div', null, h('h1.q.m', null, S.local ? `بطاقة ${P(S.me.id).name}` : 'بطاقتك السرية'), h('p', null, 'لا تدع أحداً يراها.')), slot, S.local ? '' : row, foot);
    let was = null;
    return () => { paint(); const now = activeOnes().map((p) => p.done).join(); if (now !== was) { was = now; draw(); } };
  },

  salfa_ask() {
    const { from, to, n, of } = S.turn, me = S.me.id, A = P(from), B = P(to);
    const asking = from === me, asked = to === me && !S.local;
    const foot = h('div.foot.clear');
    app.append(h('p', null, `السؤال ${n} من ${of}`),
      h('div.duel', null,
        h('div', null, token(A, 'm'), h('h1', null, asking && !S.local ? 'أنت' : A.name)),
        h('p', null, asking && !S.local ? 'تسأل' : 'يسأل'),
        h('div', null, token(B, 'm'), h('h1', null, asked ? 'أنت' : B.name))));
    if (S.me.ideas) {
      let i = 0;
      const idea = h('strong', null, S.me.ideas[0]);
      app.append(h('div.idea', null, h('p', null, 'سؤال مقترح، أو اسأل من عندك'), idea,
        h('button.link', { type: 'button', onclick: () => { i = (i + 1) % S.me.ideas.length; idea.textContent = S.me.ideas[i]; } }, 'اقتراح آخر')));
    } else if (asked) app.append(h('p.center', { style: 'font-size:19px' }, 'أجب بثقة. جواب غامض يثير الشك، وجواب واضح جداً يفضح الكلمة.'));
    else if (S.me.active) app.append(h('p.center', { style: 'font-size:19px' }, 'راقب الجواب: هل قاله من يعرف؟'));
    if (!S.me.active) app.append(late());
    foot.append(cardLink());
    if (asking || asked || S.me.host) foot.append(button('تمت الإجابة', () => send('asked', { v: S.at }), asking || asked ? '' : '.alt'));
    app.append(foot);
    return null;
  },

  salfa_discuss() {
    const foot = h('div.foot.clear.duet'), rows = h('ul.table');
    app.append(h('div', null, h('h1.q', null, 'من برا السالفة؟'), h('p', null, 'من كان جوابه عاماً؟ من سأل سؤالاً لا يناسب الكلمة؟')), rows,
      h('div.links', null, cardLink(), S.me.host && h('button.link', { type: 'button', onclick: () => send('more') }, 'دورة أسئلة أخرى')), foot);
    rows.append(...activeOnes().map((p) => h('li', null, h('div.row', null, token(p), h('span.what', null, p.name)))));
    if (S.local) { foot.append(next('صوّتوا')); return null; }
    const b = button('', () => send('ready'));
    foot.append(S.me.active ? b : late());
    if (S.me.host) foot.append(next('صوّتوا الآن', '.alt.thin'));
    return () => {
      const mine = S.players.find((p) => p.id === S.me.id)?.done;
      b.replaceChildren(mine ? 'ما زلت أفكر' : 'أنا جاهز', h('small', null, `${activeOnes().filter((p) => p.done).length} من ${activeOnes().length}`));
      b.classList.toggle('alt', !!mine);
    };
  },

  salfa_guess() {
    const mine = S.caught.includes(S.me.id), who = names(S.caught.map((id) => P(id).name));
    const head = h('div'), grid = h('div.picks.mid'), foot = h('p.center');
    app.append(head, grid, foot);
    return () => {
      const can = mine && !S.me.guess;
      head.replaceChildren(h('h1.q.m', null, mine ? (S.early ? 'ما الكلمة؟' : 'انكشفت! ما الكلمة؟') : S.early ? `${who} يقول إنه عرف الكلمة` : `كشفتم ${who}`),
        h('p', null, mine ? (S.early ? 'اختيار واحد: 4 نقاط إن أصبت.' : 'فرصة أخيرة باختيار واحد: نقطتان إن أصبت.') : 'يختار الآن من هذه الكلمات. لا تنظروا إلى الكلمة الصحيحة!'));
      grid.replaceChildren(...S.options.map((w) => {
        const b = h('button.pick', { type: 'button', dir: 'auto', disabled: !can, onclick: () => {
          if (b.sure) { send('guess', { v: w }); buzz(40); return; }
          for (const x of grid.children) { x.sure = false; press(x, false); }
          b.sure = true; press(b, true); foot.textContent = 'اضغط الكلمة مرة أخرى للتأكيد.';
        } }, w);
        press(b, S.me.guess === w); return b;
      }));
      foot.textContent = can ? '' : mine ? 'وصل اختيارك.' : '';
    };
  },

  lobby() {
    const people = h('ul.people'), title = h('h2', { style: 'font-size:28px' }), foot = h('div.foot'), sum = h('button.sum', { type: 'button', onclick: settings });
    const swap = h('div.swap', { role: 'group', 'aria-label': 'اللعبة' }, Object.entries(GAMES).map(([k, g]) => {
      const b = h('button', { type: 'button', disabled: !S.me.host, onclick: () => S.game !== k && send('game', { v: k }) }, g.name);
      press(b, k === S.game); return b;
    }));
    app.append(
      h('div.code', null, h('div', null, h('p', null, 'رمز الغرفة'), h('b', null, S.code)),
        h('button.qr', { type: 'button', 'aria-label': 'كبّر رمز QR', onclick: () => {
          sheet.kind = 'qr';
          openSheet('صوّروا الرمز بالكاميرا', h('img', { src: `/qr/${S.code}`, alt: 'رمز QR للغرفة', style: 'width:100%;display:block' }), closeBtn('إغلاق'));
        } }, h('img', { src: `/qr/${S.code}`, alt: '' }))),
      button('أرسل الرابط لأصحابك', share, '.alt'),
      h('section.stack', null, title, people), swap, sum, foot);
    let had = '';
    return () => {
      const n = S.players.length;
      title.textContent = n === 1 ? 'أنت وحدك حتى الآن' : `في الغرفة ${count(n, '', 'لاعبان', 'لاعبين', 'لاعباً')}`;
      const sig = JSON.stringify(S.players);
      if (sig !== had) {
        if (had && S.players.length > JSON.parse(had).length) sfx.pop();
        had = sig;
        people.replaceChildren(...S.players.map((p) => h('li.chip' + (p.on ? '' : '.off'), null, token(p), h('span', null, p.name),
          p.host && h('small', null, 'المضيف'), !p.on && h('small', null, 'انقطع'))));
      }
      sum.replaceChildren(h('span', null, summary()), h('u', null, S.me.host ? 'عدّل' : 'عرض'));
      const on = S.players.filter((p) => p.on).length;
      foot.replaceChildren(S.me.host
        ? button(on < 3 ? `ينقصكم ${count(3 - on, 'لاعب', 'لاعبان', '', '')}` : 'ابدأ اللعب', () => send('next', { at: S.at }), '', { disabled: on < 3 })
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
    const { min, max } = S.rule, surprise = min !== max, salfa = S.game === 'salfa';
    let chosen = [], nobody = false, mode = '';
    const head = h('div'), list = h('ul.table'), foot = h('div.foot.clear');
    app.append(head, list, S.local ? '' : h('div', null, row), foot);
    head.append(h('h1.q.m', null, surprise || max === 1 ? (salfa ? 'من برا السالفة؟' : 'من سؤاله مختلف؟') : `اختر ${count(max, '', 'شخصين', 'أشخاص', '')} ${salfa ? 'برا السالفة' : 'سؤالهم مختلف'}`),
      h('p', null, surprise ? `قد لا يكون هناك أحد، والأقصى ${max}. الاتهام الخاطئ يخصم نقطة.` : S.main || ''));
    const others = (S.answers || activeOnes()).filter((x) => x.id !== S.me.id);
    const rows = others.map(({ id, a }) => {
      const b = h('button.row', { type: 'button', onclick: () => {
        nobody = false;
        if (chosen.includes(id)) chosen = chosen.filter((x) => x !== id);
        else if (max === 1) chosen = [id];
        else if (chosen.length < max) chosen.push(id);
        else return toast(`الأقصى ${max}`);
        draw(true);
      } }, token(P(id)), salfa ? h('span.what', null, P(id).name) : [h('span.who', null, P(id).name), answerText(a)]);
      b.pid = id; return b;
    });
    list.append(...rows.map((r) => h('li', null, r)));
    const none = h('button.row', { type: 'button', onclick: () => { nobody = !nobody; chosen = []; draw(true); } }, h('span.what', null, salfa ? 'لا أحد، كلنا داخل السالفة' : 'لا أحد، السؤال واحد للجميع'));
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
    const slot = USED[S.game], used = store.get(slot, []), salfa = S.game === 'salfa';
    if (S.used && !used.includes(S.used)) store.set(slot, [...used, S.used].slice(salfa ? -800 : -180));
    const r = S.result, odds = r.odds.map(P), caught = new Set(r.caught);
    const foot = h('div.foot');
    const full = () => {
      const got = odds.filter((p) => caught.has(p.id)), fled = odds.filter((p) => !caught.has(p.id));
      const thief = salfa && r.stolen.length ? names(r.stolen.map((id) => P(id).name)) : '';
      const title = thief ? (r.early ? `${thief} عرف الكلمة قبل أن تكشفوه` : `كشفتم ${names(got.map((p) => p.name))}، لكن الكلمة ضاعت`)
        : r.early ? `${names(got.map((p) => p.name))} كشف نفسه وأخطأ`
        : !odds.length ? (salfa ? 'كلكم كنتم داخل السالفة' : 'لم يكن بينكم مختلف') : !fled.length ? `كشفتم ${names(got.map((p) => p.name))}` : !got.length ? `لم تكشفوا ${names(fled.map((p) => p.name))}` : `كشفتم ${names(got.map((p) => p.name))} ونجا ${names(fled.map((p) => p.name))}`;
      const marks = odds.map((p) => {
        const t = token(p, odds.length > 2 ? 'm' : 'l'); setTimeout(() => t.firstChild.classList.add('odd'), 350);
        const v = r.against[p.id] || 0;
        return h('figure', null, t, h('figcaption', null, p.name, h('small', null, salfa && S.guesses[p.id] ? `خمّن: ${S.guesses[p.id]}` : r.early ? '' : v ? `شكّ فيه ${count(v, 'لاعب واحد', 'لاعبان', 'لاعبين', 'لاعباً')}` : 'لم يشكّ فيه أحد')));
      });
      const ranking = S.players.filter((p) => p.active).sort((a, b) => b.score - a.score);
      app.replaceChildren(h('h1.q.center', null, title), odds.length ? h('div.odds', null, marks) : '',
        salfa ? h('div.duo', null, h('div', null, h('p', null, `السالفة (${S.cat})`), h('strong.word', { dir: 'auto' }, S.word)),
          S.decoy && odds.length ? h('div', null, h('p', null, 'كلمة من كان برا'), h('strong.word', { dir: 'auto' }, S.decoy)) : '')
        : h('div.duo', null, h('div', null, h('p', null, odds.length ? 'سؤال المجموعة' : 'سؤال الجميع'), h('strong', null, S.main)),
          odds.length ? h('div', null, h('p', null, 'السؤال المختلف'), h('strong', null, S.alt)) : ''),
        h('ul.table', null, ranking.map((p) => {
          const v = r.votes[p.id], g = r.gain[p.id] || 0;
          return h('li', null, h('div.row', null, token(p, '', r.odds.includes(p.id)),
            h('span.votes', null, h('b', null, p.name), r.early ? '' : !v ? 'لم يصوّت' : v.length ? `شكّ في ${names(v.map((x) => P(x).name))}` : 'قال: لا أحد'),
            h('span.gain' + (g ? '.up' : ''), null, g ? `+${g}` : '0'), h('span.total', { 'aria-label': `المجموع ${p.score}` }, String(p.score))));
        })), foot);
      const mine = r.gain[S.me.id];
      if (mine || S.local) sfx.win(); else sfx.lose();
      buzz([40, 60, 120]);
      update = paint; paint();
    };
    const paint = () => foot.replaceChildren(S.me.host ? next(S.last ? 'أعلن الفائز' : 'الجولة التالية') : h('p.center', null, `بانتظار ${hostName()}`));
    if (calm.matches || (salfa && r.caught.length)) return full(), paint;
    const key = screenKey;
    app.append(h('div.hush', null, h('h1.q', null, salfa ? (S.cfg.odd === 'x' ? 'هل كان بينكم أحد برا السالفة؟' : 'برا السالفة هو…') : S.cfg.odd === 'x' ? 'هل كان بينكم مختلف؟' : 'السؤال المختلف كان عند…')));
    setTimeout(() => { if (screenKey === key) full(); }, 1900);
    return null;
  },

  final() {
    const rank = [...S.players].sort((a, b) => b.score - a.score), top = rank[0]?.score || 0;
    const winners = rank.filter((p) => p.score === top);
    const f = S.final, who = (x) => names(x.ids.map((id) => P(id).name));
    const foot = h('div.foot');
    app.append(h('div.center.stack', null, h('p', { style: 'font-size:20px' }, winners.length > 1 ? 'تعادل على المركز الأول' : 'الفائز'), h('h1.champ' + (winners.length > 2 ? '.many' : ''), null, names(winners.map((p) => p.name)))),
      h('ul.table', null, rank.map((p) => h('li', null, h('div.row', null, token(p), h('span.votes', null, h('b', null, p.name)), h('span.total', null, String(p.score)))))),
      f?.hits ? h('div.award', null, h('b', null, `أدقّ عين: ${who(f.hits)}`), `${S.game === 'salfa' ? 'كشف برا السالفة' : 'كشف المختلف'} ${count(f.hits.n, 'مرة واحدة', 'مرتين', 'مرات', 'مرة')}`) : '',
      f?.escapes ? h('div.award', null, h('b', null, `أفضل ممثل: ${who(f.escapes)}`), `${S.game === 'salfa' ? 'كان برا السالفة' : 'كان المختلف'} وأفلت ${count(f.escapes.n, 'مرة واحدة', 'مرتين', 'مرات', 'مرة')}`) : '',
      f?.steals ? h('div.award', null, h('b', null, `خاطف السالفة: ${who(f.steals)}`), `عرف الكلمة وهو برا ${count(f.steals.n, 'مرة واحدة', 'مرتين', 'مرات', 'مرة')}`) : '',
      f?.framed ? h('div.award', null, h('b', null, `المتهم البريء: ${who(f.framed)}`), `شكّوا فيه ظلماً ${count(f.framed.n, 'مرة واحدة', 'مرتين', 'مرات', 'مرة')}`) : '',
      foot);
    return () => foot.replaceChildren(S.me.host ? next('العبوا مرة أخرى') : h('p.center', null, `بانتظار ${hostName()} للعبة جديدة`));
  },
};

/* ---------- البداية ---------- */
const at = pathCode();
if (session && at && at !== session.code) { session = null; store.set('session', null); }
if (!session) route();
connect();
})();
