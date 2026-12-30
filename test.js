'use strict';
/* node test.js : يحاكي آلاف الجولات ثم يشغّل سيرفراً حقيقياً بلاعبين عبر WebSocket */
const assert = require('assert');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const { Room, oddCap } = require('./core');
const GAMES = { quiz: require('./quiz'), salfa: require('./salfa') };
const { PAIRS } = require('./questions');
const { WORDS, TOPICS, IDEAS } = require('./words');

let clock = Date.now();
const realNow = Date.now;
const rnd = (n) => Math.floor(Math.random() * n);

function engine() {
  Date.now = () => clock;
  let rounds = 0, zero = 0, escapes = 0, oddTotal = 0; const flips = [0, 0];
  for (let g = 0; g < 600; g++) {
    const n = 3 + rnd(14), room = new Room('1000', () => {}, GAMES);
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
        if (p === silent) room.act(p, 'draft', val); else room.act(p, 'answer', val);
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
  const tally = {}; const room = new Room('1', () => {}, GAMES);
  for (let i = 0; i < 6; i++) room.add('p' + i);
  room.cfg.rounds = 15;
  for (let g = 0; g < 200; g++) { room.phase = 'lobby'; room.start(); for (let i = 0; i < 15; i++) { [...room.r.odds].forEach((id) => { tally[id] = (tally[id] || 0) + 1; room.byId(id).stats.odd++; }); room.nextRound(); } }
  const c = Object.values(tally); assert(Math.max(...c) - Math.min(...c) < 90, c.join());
  // خروج المختلف والمضيف في منتصف الجولة
  const q = new Room('2', () => {}, GAMES); const ps = [...'abcd'].map((x) => q.add(x).player);
  q.start(); clock += 3600; q.tick(clock); const odd = q.byId([...q.r.odds][0]);
  q.remove(odd); if (odd !== ps[0]) q.remove(ps[0]);
  q.live.forEach((p) => q.act(p, 'answer', q.r.pair.type === 'p' ? odd.id : '5')); assert.equal(q.phase, 'reveal');
  q.next(); q.next(); assert.equal(q.phase, 'vote'); clock += 46000; q.tick(clock); assert.equal(q.phase, 'result');
  assert.equal(q.live.filter((p) => p.host).length, 1);
  console.log(`محاكاة: ${rounds} جولة، ${zero} بلا مختلف، نجاة عشوائية ${(escapes / oddTotal * 100).toFixed(0)}%، تبديل السؤالين ${flips}، توزيع ${c}`);
  Date.now = realNow;
}

/* «برا السالفة»: آلاف الجولات بكل الإعدادات */
function salfa() {
  Date.now = () => clock;
  for (const c of Object.keys(TOPICS)) {
    const w = WORDS.filter((x) => x.cat === c);
    assert(w.length >= 16 && [1, 2, 3].every((d) => w.some((x) => x.diff === d)) && IDEAS[c].length >= 8, c);
    for (const x of w) assert(w.filter((y) => y.group === x.group).length >= 4, x.w);
  }
  assert.equal(new Set(WORDS.map((w) => w.id)).size, WORDS.length);
  let rounds = 0, early = 0, steals = 0, guesses = 0, backAsk = 0, turnsSeen = 0;
  for (let g = 0; g < 700; g++) {
    const n = 3 + rnd(14), room = new Room('1000', () => {}, GAMES, 'salfa');
    room.local = g % 6 === 0;
    for (let i = 0; i < n; i++) assert(room.add('ل' + i).player);
    room.configure({ odd: ['1', '2', '3', 'x'][g % 4], laps: 1 + rnd(3), blind: g % 5 === 0, hint: g % 3 !== 0, turn: [30, -1][rnd(2)], talk: [30, -1][rnd(2)], rounds: 3, level: ['up', '1', '2', '3'][rnd(4)], cats: g % 7 ? undefined : ['sec', 'cs'], evil: 1 });
    assert.equal(room.start(), null);
    while (room.phase !== 'final') {
      const { r } = room, active = room.active, { blind, hint } = room.cfg, word = r.word.w;
      assert.equal(room.phase, 'deal');
      for (const p of active) {
        const v = room.view(p), card = v.me.card, js = JSON.stringify(v);
        assert(!/"odds"|"decoy"|"word":\{/.test(js), 'تسريب');
        if (!r.odds.has(p.id)) assert(card.word === word && !card.out);
        else if (blind) assert(!card.out && card.word !== word && WORDS.find((w) => w.w === card.word && w.cat === r.word.cat && w.group === r.word.group));
        else { assert(card.out && !card.word && !js.includes(JSON.stringify(word)), 'برا السالفة رأى الكلمة'); assert.equal(card.cat, hint ? TOPICS[r.word.cat] : null); }
      }
      active.forEach((p) => room.act(p, 'ready')); assert.equal(room.phase, 'ask');
      assert.equal(r.turns.length, n * room.cfg.laps);
      for (let k = 0; k < room.cfg.laps; k++) {   // كل دورة: كل لاعب يسأل مرة ويُسأل مرة
        const L = r.turns.slice(k * n, k * n + n);
        assert.equal(new Set(L.map((t) => t.from)).size, n); assert.equal(new Set(L.map((t) => t.to)).size, n);
      }
      r.turns.forEach((t, i) => { assert.notEqual(t.from, t.to); turnsSeen++; const b = r.turns[i - 1]; if (b && b.from === t.to && b.to === t.from) { backAsk++; assert(n < 5, 'رد السؤال على السائل'); } });
      const oddOne = room.byId([...r.odds][0]);
      let done = false, guard = 0;
      while (room.phase === 'ask') {
        assert(guard++ < 200);
        const t = r.turns[r.turn], at = room.at, by = room.byId(t.from);
        const ideas = room.view(by).me.ideas; assert.equal(ideas.length, 4);
        if (!hint && !blind) assert(!ideas.some((q) => IDEAS[r.word.cat].includes(q)), 'الاقتراح يفضح الفئة');
        assert(!room.view(room.byId(t.to)).me.ideas);
        const stranger = active.find((p) => p.id !== t.from && p.id !== t.to && !p.host);
        if (stranger) { room.act(stranger, 'asked', at); assert.equal(room.at, at); }
        if (g % 9 === 0 && r.turn === 2 && oddOne) {
          const crew = active.find((p) => !r.odds.has(p.id)); room.act(crew, 'early'); assert.equal(room.phase, 'ask');
          room.act(oddOne, 'early');
          if (room.phase === 'guess') { done = true; early++; break; }
        }
        if (Math.random() < .3 && room.cfg.turn > 0) { clock += 31000; room.tick(clock); } else room.act(by, 'asked', at);
        room.act(by, 'asked', at);   // ضغطة متأخرة لا تقفز سؤالين
      }
      if (!done) {
        assert.equal(room.phase, 'discuss');
        const host = active.find((p) => p.host);
        if (Math.random() < .2) { room.act(host, 'more'); assert.equal(room.phase, 'ask'); room.next(); assert.equal(room.phase, 'discuss'); }
        active.forEach((p) => room.act(p, 'ready')); assert.equal(room.phase, 'vote'); assert.equal(room.endsAt === 0, room.local);
        const rule = room.voteRule();
        for (const p of active) {
          const others = active.filter((q) => q !== p).sort((a, b) => (Math.random() < .5 ? r.odds.has(b.id) - r.odds.has(a.id) : 0));
          if (room.phase === 'vote') room.act(p, 'vote', others.slice(0, rule.min === rule.max ? rule.max : rnd(rule.max + 1)).map((q) => q.id));
        }
      }
      if (room.phase === 'guess') {
        assert.equal(new Set(r.options).size, 8); assert(r.options.includes(word)); if (r.decoy) assert(!r.options.includes(r.decoy.w));
        assert.notEqual(room.view(room.byId(r.caught[0])).me.card.word, word);
        for (const id of r.caught) {
          guesses++;
          room.act(room.byId(id), 'guess', 'كلمة ليست هنا'); assert(!(id in r.guesses));
          if (Math.random() < .15 && !room.local) { clock += 32000; room.tick(clock); break; }
          room.act(room.byId(id), 'guess', Math.random() < .5 ? word : r.options.find((o) => o !== word));
        }
      }
      assert.equal(room.phase, 'result');
      const { gain, caught, stolen, early: e } = r.result; steals += stolen.length; rounds++;
      for (const p of active) {
        const x = gain[p.id]; assert(x >= 0 && x <= 5);
        if (r.odds.has(p.id)) assert.equal(x, e ? (stolen.length ? 4 : 0) : stolen.includes(p.id) ? 2 : caught.includes(p.id) ? 0 : r.result.against[p.id] ? 3 : 5);
      }
      room.next();
    }
    room.next(); assert.equal(room.phase, 'lobby'); room.setGame('quiz'); assert.equal(room.game, 'quiz'); room.setGame('__proto__'); assert.equal(room.game, 'quiz');
  }
  // السائل والمضيف وبرا السالفة يخرجون في منتصف الأسئلة
  for (let i = 0; i < 200; i++) {
    const q = new Room('3', () => {}, GAMES, 'salfa'); [...'abcdef'].forEach((x) => q.add(x));
    q.start(); q.live.forEach((p) => q.act(p, 'ready'));
    q.remove(q.byId(q.r.turns[q.r.turn].from)); q.remove(q.byId([...q.r.odds][0]));
    let guard = 0;
    while (q.phase !== 'result') { assert(guard++ < 80, q.phase); clock += 61000; q.tick(clock); q.live.forEach((p) => q.setOnline(p, true)); }
    assert.equal(q.live.filter((p) => p.host).length, 1); assert.equal(q.next(), null);
  }
  console.log(`برا السالفة: ${rounds} جولة، ${guesses} تخمين أخير نجح منها ${steals}، ${early} تخمين مبكر، رد مباشر ${backAsk} من ${turnsSeen} (فقط مع أقل من 5)`);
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
    all[1].send('cfg', { v: { rounds: 15 } }); all[1].send('next', { at: 'quiz.lobby.0.0' });
    host.send('cfg', { v: { odd: '2', reveal: 'all', rounds: 3 } }); await until(() => all[9].s.cfg.rounds === 3); assert.equal(host.s.phase, 'lobby');
    host.send('next', { at: 'quiz.lobby.0.0' });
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
      host.send('next', { at: `quiz.discuss.${round}.0` }); host.send('next', { at: `quiz.discuss.${round}.0` });
      await until(() => all.every((c) => c.s.phase === 'vote'));
      all.forEach((c) => c.send('vote', { v: c.s.players.filter((p) => p.id !== c.s.me.id).slice(0, 2).map((p) => p.id) }));
      await until(() => all.every((c) => c.s.phase === 'result'));
      host.send('next', { at: `quiz.result.${round}.0` });
    }
    await until(() => all.every((c) => c.s.phase === 'final'));
    // الغرفة نفسها تنتقل إلى «برا السالفة»
    host.send('next', { at: host.s.at }); await until(() => all.every((c) => c.s.phase === 'lobby'));
    all[4].send('game', { v: 'salfa' }); host.send('game', { v: 'salfa' }); host.send('cfg', { v: { odd: '2', laps: 1, rounds: 3 } });
    await until(() => all.every((c) => c.s.game === 'salfa' && c.s.cfg.laps === 1));
    host.send('next', { at: host.s.at }); await until(() => all.every((c) => c.s.phase === 'deal'));
    const outs = all.filter((c) => c.s.me.card.out); assert.equal(outs.length, 2); assert.equal(new Set(all.filter((c) => !c.s.me.card.out).map((c) => c.s.me.card.word)).size, 1);
    all.forEach((c) => c.send('ready')); await until(() => all.every((c) => c.s.phase === 'ask'));
    for (let i = 1; i <= 10; i++) { await until(() => all.every((c) => c.s.phase === 'ask' && c.s.turn.n === i)); const c = all.find((x) => x.s.me.id === x.s.turn.from); assert.equal(all.filter((x) => x.s.me.ideas).length, 1); c.send('asked', { v: c.s.at }); }
    await until(() => all.every((c) => c.s.phase === 'discuss')); all.forEach((c) => c.send('ready'));
    await until(() => all.every((c) => c.s.phase === 'vote'));
    const ids = outs.map((c) => c.s.me.id);
    all.forEach((c) => c.send('vote', { v: ids.includes(c.s.me.id) ? all.slice(0, 3).map((x) => x.s.me.id).filter((x) => x !== c.s.me.id).slice(0, 2) : ids }));
    await until(() => all.every((c) => c.s.phase === 'guess')); outs.forEach((c) => c.send('guess', { v: c.s.options[0] }));
    await until(() => all.every((c) => c.s.phase === 'result')); assert.equal(host.s.result.caught.length, 2);
    host.send('leave'); await until(() => all[1].s.me.host);
    all[1].send('kick', { id: all[2].s.me.id }); await until(() => all[2].inbox.some((m) => m.t === 'kicked'));
    for (const [p, type] of [['/', 'text/html'], ['/' + host.code, 'text/html'], ['/app.js', 'text/javascript'], ['/local.js', 'text/javascript'], ['/salfa', 'text/html'], ['/quiz', 'text/html'], ['/qr/1234', 'image/svg'], ['/og.png', 'image/png'], ['/healthz', 'text/plain']]) {
      const r = await fetch(`http://localhost:${port}${p}`); assert(r.ok && r.headers.get('content-type').startsWith(type), p);
    }
    console.log('الشبكة: 10 لاعبين، 3 جولات، انقطاع وعودة، انتقال المضيف، إخراج لاعب، والانتقال بين اللعبتين: نجح');
  } finally { srv.kill(); }
}
engine();
salfa();
network().then(() => { console.log('كل الاختبارات نجحت، والأسئلة ' + PAIRS.length + ' زوجاً، والكلمات ' + WORDS.length); process.exit(0); }, (e) => { console.error(e); process.exit(1); });
