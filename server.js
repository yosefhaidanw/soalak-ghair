'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode-terminal/vendor/QRCode');
const QRLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');
const { Room, randomInt } = require('./core');
const GAMES = { quiz: require('./quiz'), salfa: require('./salfa') };
const BANK_IDS = new Set(Object.values(GAMES).flatMap((g) => g.bank.map((x) => x.id)));

const PORT = process.env.PORT || 3000;
const file = (n) => fs.readFileSync(path.join(__dirname, n));
/* وضع «هاتف واحد»: نفس ملفات القواعد مجمّعة للمتصفح */
const LOCAL = `(()=>{'use strict';const M={},require=(n)=>M[n];\n${['core', 'words', 'salfa'].map((n) =>
  `M['./${n}']=(()=>{const module={exports:{}};\n${file(n + '.js')}\nreturn module.exports})();`).join('\n')}
window.SG={Room:M['./core'].Room,oddCap:M['./core'].oddCap,games:{salfa:M['./salfa']}};})();`;
const VERSION = createHash('sha1').update(LOCAL).update(file('app.js')).update(file('style.css')).digest('hex').slice(0, 8);
const HTML = file('index.html').toString()
  .replaceAll('%V%', VERSION)
  .replace('%CATS%', JSON.stringify(Object.fromEntries(Object.entries(GAMES).map(([k, g]) => [k, g.topics]))).replaceAll('"', '&quot;'));
const STATIC = {
  '/app.js': ['text/javascript; charset=utf-8', file('app.js')],
  '/local.js': ['text/javascript; charset=utf-8', LOCAL],
  '/style.css': ['text/css; charset=utf-8', file('style.css')],
  '/og.png': ['image/png', file('og.png')],
};
const rooms = new Map();

/* ---------- HTTP ---------- */
function qrSvg(text) {
  const qr = new QRCode(-1, QRLevel.M);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 2} ${y + 2}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n + 4}v${n + 4}H0z"/><path fill="#2a0f2e" d="${d}"/></svg>`;
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  const host = /^[\w.:-]+$/.test(req.headers.host || '') ? req.headers.host : 'localhost';
  const proto = req.headers['x-forwarded-proto']?.split(',')[0] === 'https' ? 'https' : 'http';
  const send = (code, type, body, cache = 'no-cache') => {
    res.writeHead(code, {
      'content-type': type, 'cache-control': cache, 'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
      'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' ws://${host} wss://${host}; base-uri 'none'; form-action 'none'`,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', '');
  if (pathname === '/healthz') return send(200, 'text/plain', 'ok');
  if (STATIC[pathname]) return send(200, ...STATIC[pathname], 'public, max-age=31536000, immutable');
  const qr = pathname.match(/^\/qr\/(\d{4})$/);
  if (qr) return send(200, 'image/svg+xml', qrSvg(`${proto}://${host}/${qr[1]}`));
  if (['/', '/quiz', '/salfa'].includes(pathname) || /^\/\d{4}$/.test(pathname)) {
    return send(200, 'text/html; charset=utf-8', HTML.replaceAll('%ORIGIN%', `${proto}://${host}`));
  }
  res.writeHead(302, { location: '/' });
  res.end();
});

/* ---------- WebSocket ---------- */
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
const tell = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };

function broadcast(room) {
  room.touched = Date.now();
  for (const p of room.players) if (p.ws) tell(p.ws, room.view(p));
}
function newRoom(game) {
  if (rooms.size >= 2000) return null;
  let code;
  do code = String(1000 + randomInt(9000)); while (rooms.has(code));
  const room = new Room(code, broadcast, GAMES, game);
  rooms.set(code, room);
  return room;
}
function attach(ws, room, p) {
  if (p.ws && p.ws !== ws) { p.ws.player = null; tell(p.ws, { t: 'replaced' }); p.ws.close(); }
  p.ws = ws; ws.player = p; ws.room = room;
  tell(ws, { t: 'joined', code: room.code, id: p.id, token: p.token });
  room.setOnline(p, true);
}
function detach(ws) {
  const { player, room } = ws;
  ws.player = ws.room = null;
  if (player && player.ws === ws) { player.ws = null; room.setOnline(player, false); }
}

const onMessage = {
  create(ws, m) {
    const room = newRoom(m.game);
    if (!room) return tell(ws, { t: 'error', m: 'السيرفر مزدحم، حاول بعد قليل' });
    const { player, error } = room.add(m.name);
    if (error) { rooms.delete(room.code); return tell(ws, { t: 'error', m: error }); }
    if (Array.isArray(m.used)) {
      for (const id of m.used.slice(-900)) if (BANK_IDS.has(id)) room.used.add(id);
    }
    attach(ws, room, player);
  },
  join(ws, m) {
    const room = rooms.get(String(m.code));
    if (!room) {
      if (++ws.misses > 15) return ws.close();
      return tell(ws, { t: 'error', m: 'لا توجد غرفة بهذا الرمز، تأكد من الأرقام', gone: true });
    }
    const { player, error } = room.add(m.name);
    if (error) return tell(ws, { t: 'error', m: error });
    attach(ws, room, player);
  },
  resume(ws, m) {
    const room = rooms.get(String(m.code));
    const p = room && room.players.find((q) => q.token === m.token && !q.gone);
    if (!p) return tell(ws, { t: 'lost' });
    attach(ws, room, p);
  },
};
const inRoom = {
  leave: (r, p) => { const { ws } = p; p.ws = null; if (ws) ws.player = ws.room = null; r.remove(p); },
};
const hostOnly = {
  game: (r, p, m) => r.setGame(m.v),
  cfg: (r, p, m) => r.configure(m.v),
  // الهاتف يرسل المرحلة التي يراها، فلا تقفز ضغطة متأخرة مرحلتين
  next: (r, p, m) => { if (m.at === r.at) { const e = r.next(); if (e) tell(p.ws, { t: 'error', m: e }); } },
  finish: (r) => r.finish(),
  kick: (r, p, m) => {
    const q = r.byId(m.id);
    if (!q || q === p) return;
    if (q.ws) { tell(q.ws, { t: 'kicked' }); q.ws.player = q.ws.room = null; q.ws = null; }
    r.remove(q);
  },
};

wss.on('connection', (ws) => {
  ws.misses = 0; ws.alive = true; ws.budget = 40;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('close', () => detach(ws));
  ws.on('message', (raw) => {
    ws.alive = true;
    if (--ws.budget < 0) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'ping') return tell(ws, { t: 'pong' });
    const has = (o) => Object.hasOwn(o, m.t);
    try {
      if (has(onMessage)) { if (!ws.player) onMessage[m.t](ws, m); return; }
      const { player: p, room } = ws;
      if (!p) return;
      if (has(inRoom)) inRoom[m.t](room, p, m);
      else if (has(hostOnly)) { if (p.host) hostOnly[m.t](room, p, m); }
      else room.act(p, m.t, m.v);
    } catch (e) { console.error(e); }
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    try { room.tick(now); } catch (e) { console.error(e); }
    if (!room.players.length || (!room.players.some((p) => p.on) && now - room.touched > 15 * 60e3)) rooms.delete(code);
  }
}, 250).unref();
setInterval(() => { for (const ws of wss.clients) ws.budget = Math.min(40, ws.budget + 10); }, 1000).unref();
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
}, 15000).unref();

server.listen(PORT, () => console.log(`الموقع يعمل على المنفذ ${PORT}`));
