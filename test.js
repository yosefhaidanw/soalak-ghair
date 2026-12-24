'use strict';
/* node test.js : يحاكي آلاف الجولات ثم يشغّل سيرفراً حقيقياً بلاعبين عبر WebSocket */
const assert = require('assert');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const { Room, oddCap } = require('./game');
const { PAIRS } = require('./questions');

let clock = Date.now();
const realNow = Date.now;
const rnd = (n) => Math.floor(Math.random() * n);

function engine() {
  Date.now = () => clock;
  let rounds = 0, zero = 0, escapes = 0, oddTotal = 0; const flips = [0, 0];
  for (let g = 0; g < 600; g++) {
    const n = 3 + rnd(14), room = new Room('1000', () => {});
    for (let i = 0; i < n; i++) assert(room.add('ل' + i).player);
    assert(room.add('ل0').error, 'اسم مكرر');
    room.configure({ odd: ['1', '2', '3', 'x'][g % 4], level: ['up', '1', '2', '3'][rnd(4)], rounds: [3, 5, 7][rnd(3)], fog: g % 5 === 0, reveal: g % 2 ? 'one' : 'all', talk: g % 3 ? 0 : -1, answer: 999, cats: g % 7 ? undefined : ['num', 'group'] });
    assert.equal(room.cfg.answer, 20);
    assert.equal(room.start(), null);
    const seen = new Set();
    while (room.phase !== 'final') {
      const r = room.r, active = room.active, k = r.odds.size;
      assert(!seen.has(r.pair.id), 'سؤال مكرر'); seen.add(r.pair.id);
      if (room.cfg.odd !== 'x') assert.equal(k, Math.min(+room.cfg.odd, oddCap(n)));
      assert(k <= 3 && k * 2 < n); if (!k) zero++;
      flips[r.main === r.pair.a ? 0 : 1]++;
      assert.equal(room.phase, 'count'); assert(!JSON.stringify(room.view(active[0])).includes(r.main));
      clock += 3600; room.tick(clock); assert.equal(room.phase, 'answer');
      for (const p of active) {
        const v = JSON.stringify(room.view(p)), odd = r.odds.has(p.id);
        assert(v.includes(odd ? r.alt : r.main)); assert(!v.includes(odd ? r.main : r.alt), 'تسريب السؤال الآخر');
        assert(!/odds|alt"|"main/.test(v), 'تسريب');
      }
      const silent = Math.random() < .3 ? active[rnd(n)] : null;
      for (const p of active) {
        const val = r.pair.type === 'p' ? active[rnd(n)].id : r.pair.type === 'n' ? '٧' : 'جواب' + p.id;
        if (p === silent) room.draft(p, val); else room.answer(p, val);
      }
      if (silent) { assert.equal(room.phase, 'answer'); clock += 21000; room.tick(clock); assert(r.answers[silent.id], 'المسودة تُحفظ'); }
      if (r.pair.type === 'n') assert.equal(r.answers[active[0].id], '7');
      let guard = 0;
      while (room.phase === 'reveal') { clock += 4100; room.tick(clock); assert(guard++ < 40); }
      assert.equal(room.phase, 'discuss');
      const dv = JSON.stringify(room.view(active[0]));
      assert(!dv.includes('"odds"') && !dv.includes('"alt"')); if (room.cfg.fog) assert(!('main' in room.view(active[0])));
      active.forEach((p) => room.ready(p)); assert.equal(room.phase, 'vote');
      const rule = room.voteRule();
      for (const p of active) {
        const others = active.filter((q) => q !== p).sort(() => Math.random() - .5);
        room.vote(p, [p.id]); if (rule.min > 0) assert(!(p.id in r.votes), 'لا يصوّت لنفسه');
        if (room.phase === 'vote') room.vote(p, others.slice(0, rule.min === rule.max ? rule.max : rnd(rule.max + 1)).map((q) => q.id));
      }
      assert.equal(room.phase, 'result');
      escapes += k - r.result.caught.length; oddTotal += k; rounds++;
      for (const p of active) { const x = r.result.gain[p.id]; assert(x >= 0 && x <= 5); if (r.odds.has(p.id)) assert(r.result.caught.includes(p.id) ? x === 0 : x >= 3); }
      room.next();
    }
    room.next(); assert.equal(room.phase, 'lobby');
  }
  // توزيع المختلف: لا أحد مظلوم ولا أحد محمي
  const tally = {}; const room = new Room('1', () => {});
  for (let i = 0; i < 6; i++) room.add('p' + i);
  room.cfg.rounds = 15;
  for (let g = 0; g < 200; g++) { room.phase = 'lobby'; room.start(); for (let i = 0; i < 15; i++) { [...room.r.odds].forEach((id) => { tally[id] = (tally[id] || 0) + 1; room.byId(id).stats.odd++; }); room.nextRound(); } }
  const c = Object.values(tally); assert(Math.max(...c) - Math.min(...c) < 90, c.join());
  // خروج المختلف والمضيف في منتصف الجولة
  const q = new Room('2', () => {}); const ps = [...'abcd'].map((x) => q.add(x).player);
  q.start(); clock += 3600; q.tick(clock); const odd = q.byId([...q.r.odds][0]);
  q.remove(odd); if (odd !== ps[0]) q.remove(ps[0]);
  q.live.forEach((p) => q.answer(p, q.r.pair.type === 'p' ? odd.id : '5')); assert.equal(q.phase, 'reveal');
  q.next(); q.next(); assert.equal(q.phase, 'vote'); clock += 46000; q.tick(clock); assert.equal(q.phase, 'result');
  assert.equal(q.live.filter((p) => p.host).length, 1);
  console.log(`محاكاة: ${rounds} جولة، ${zero} بلا مختلف، نجاة عشوائية ${(escapes / oddTotal * 100).toFixed(0)}%، تبديل السؤالين ${flips}، توزيع ${c}`);
  Date.now = realNow;
}

async function network() {
  const port = 3999, srv = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => srv.stdout.once('data', r));
  try {
    const open = async (first) => {
      const c = { s: null, inbox: [] };
      c.ws = new WebSocket(`ws://localhost:${port}`);
      await new Promise((r) => c.ws.once('open', r));
      c.ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'state') c.s = m; else { c.inbox.push(m); if (m.t === 'joined') Object.assign(c, m); } });
      c.send = (t, d) => c.ws.send(JSON.stringify({ t, ...d }));
      if (first) c.send(...first);
      return c;
    };
    const until = async (f, ms = 9000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout ' + f); await new Promise((r) => setTimeout(r, 15)); } };
    const host = await open(['create', { name: 'مضيف' }]); await until(() => host.code);
    const all = [host];
    for (let i = 1; i < 10; i++) all.push(await open(['join', { code: host.code, name: 'لاعب' + i }]));
    await until(() => host.s.players.length === 10);
    const bad = await open(['join', { code: '0000', name: 'x' }]); await until(() => bad.inbox.length); assert(bad.inbox[0].gone);
    for (const junk of ['{', '[]', 'null', '{"t":"constructor"}', '{"t":"__proto__"}', '{"t":"vote","v":5}']) bad.ws.send(junk);
    all[1].send('cfg', { v: { rounds: 15 } }); all[1].send('next', { at: 'lobby0' });
    host.send('cfg', { v: { odd: '2', reveal: 'all', rounds: 3 } }); await until(() => all[9].s.cfg.rounds === 3); assert.equal(host.s.phase, 'lobby');
    host.send('next', { at: 'lobby0' });
    for (let round = 1; round <= 3; round++) {
      await until(() => all.every((c) => c.s.phase === 'answer' && c.s.round === round));
      const qs = {}; all.forEach((c) => { qs[c.s.me.q] = (qs[c.s.me.q] || 0) + 1; });
      assert.deepEqual(Object.values(qs).sort(), [2, 8]);
      if (round === 2) { // انقطاع ثم عودة بالهوية نفسها
        all[3].ws.terminate(); await until(() => !host.s.players[3].on);
        const back = await open(['resume', { code: host.code, token: all[3].token }]); await until(() => back.s); assert.equal(back.s.me.id, all[3].id);
        assert.equal(back.s.phase, 'answer'); back.id = all[3].id; back.token = all[3].token; all[3] = back;
      }
      all.forEach((c, i) => c.send('answer', { v: c.s.type === 'p' ? c.s.players[0].id : c.s.type === 'n' ? '5' : 'إجابة ' + i }));
      await until(() => all.every((c) => c.s.phase === 'discuss')); assert.equal(host.s.answers.length, 10);
      host.send('next', { at: 'discuss' + round }); host.send('next', { at: 'discuss' + round });
      await until(() => all.every((c) => c.s.phase === 'vote'));
      all.forEach((c) => c.send('vote', { v: c.s.players.filter((p) => p.id !== c.s.me.id).slice(0, 2).map((p) => p.id) }));
      await until(() => all.every((c) => c.s.phase === 'result'));
      host.send('next', { at: 'result' + round });
    }
    await until(() => all.every((c) => c.s.phase === 'final'));
    host.send('leave'); await until(() => all[1].s.me.host);
    all[1].send('kick', { id: all[2].s.me.id }); await until(() => all[2].inbox.some((m) => m.t === 'kicked'));
    for (const [p, type] of [['/', 'text/html'], ['/' + host.code, 'text/html'], ['/app.js', 'text/javascript'], ['/qr/1234', 'image/svg'], ['/og.png', 'image/png'], ['/healthz', 'text/plain']]) {
      const r = await fetch(`http://localhost:${port}${p}`); assert(r.ok && r.headers.get('content-type').startsWith(type), p);
    }
    console.log('الشبكة: 10 لاعبين، 3 جولات، انقطاع وعودة، انتقال المضيف، إخراج لاعب: نجح');
  } finally { srv.kill(); }
}
engine();
network().then(() => { console.log('كل الاختبارات نجحت، والأسئلة ' + PAIRS.length); process.exit(0); }, (e) => { console.error(e); process.exit(1); });
