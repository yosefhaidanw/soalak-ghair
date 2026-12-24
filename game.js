'use strict';
/* منطق اللعبة كاملاً، دون أي شبكة. السيرفر وحده يعرف من سؤاله مختلف. */
const { randomInt, randomBytes } = require('crypto');
const { CATEGORIES, PAIRS } = require('./questions');

const MIN_PLAYERS = 3;
const MAX_PLAYERS = 16;
const COLORS = 16;
const T = { count: 3500, voteMs: 45000, firstReveal: 4000, eachReveal: 3200, grace: 900, offline: 12000 };

const OPTIONS = {
  odd: ['1', '2', '3', 'x'],              // x = مفاجأة: من صفر إلى الحد الأقصى
  answer: [10, 15, 20, 30, 45],
  talk: [0, 60, 120, 180, 300, -1],       // 0 = حسب عدد اللاعبين ، -1 = بلا وقت
  rounds: [3, 5, 7, 10, 15],
  level: ['up', '1', '2', '3'],
  reveal: ['one', 'all'],
  fog: [false, true],
};
const DEFAULTS = () => ({
  odd: '1', answer: 20, talk: 0, rounds: 5, level: 'up', reveal: 'one', fog: false,
  cats: Object.keys(CATEGORIES),
});

const pick = (arr) => arr[randomInt(arr.length)];
const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const chance = (p) => randomInt(1000) < p * 1000;
const clean = (s, max) => String(s ?? '')
  .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, max);

/* المختلفون يبقون أقلية دائماً */
const oddCap = (n) => Math.max(1, Math.min(3, Math.floor((n - 1) / 2)));

class Room {
  constructor(code, onChange) {
    this.code = code;
    this.onChange = onChange;
    this.players = [];
    this.cfg = DEFAULTS();
    this.used = new Set();
    this.phase = 'lobby';
    this.round = 0;
    this.endsAt = 0;
    this.r = null;
    this.final = null;
    this.touched = Date.now();
  }

  /* ---------- اللاعبون ---------- */
  add(name) {
    name = clean(name, 14);
    if (!name) return { error: 'اكتب اسمك أولاً' };
    const same = this.players.find((p) => p.name === name && !p.gone);
    if (same) {
      if (same.on) return { error: 'هذا الاسم موجود في الغرفة، اختر اسماً آخر' };
      same.token = randomBytes(12).toString('hex');   // عاد من متصفح آخر بنفس الاسم
      return { player: same };
    }
    if (this.players.length >= MAX_PLAYERS) return { error: `الغرفة ممتلئة (${MAX_PLAYERS} لاعباً)` };
    const taken = new Set(this.players.map((p) => p.color));
    let color = 0;
    while (taken.has(color) && color < COLORS - 1) color++;
    const p = {
      id: randomBytes(4).toString('hex'), token: randomBytes(12).toString('hex'),
      name, color, on: true, seen: Date.now(), host: !this.players.some((q) => q.host),
      active: false, gone: false, score: 0,
      stats: { odd: 0, hits: 0, escapes: 0, framed: 0 },
    };
    this.players.push(p);
    return { player: p };
  }
  byId(id) { return this.players.find((p) => p.id === id); }
  get live() { return this.players.filter((p) => !p.gone); }
  get active() { return this.players.filter((p) => p.active); }

  setOnline(p, on) {
    p.on = on; p.seen = Date.now();
    this.onChange(this);
  }
  remove(p) {
    p.gone = true; p.on = false; p.seen = 0;
    if (['lobby', 'result', 'final'].includes(this.phase)) this.players = this.players.filter((q) => q !== p);
    this.fixHost();
    this.progress();
    this.onChange(this);
  }
  fixHost() {
    const now = Date.now();
    const h = this.players.find((p) => p.host);
    if (h && !h.gone && (h.on || now - h.seen < T.offline)) return false;
    const next = this.live.find((p) => p.on);
    if (!next || next === h) return false;
    if (h) h.host = false;
    next.host = true;
    return true;
  }

  /* ---------- الإعدادات ---------- */
  configure(patch) {
    if (this.phase !== 'lobby' || !patch || typeof patch !== 'object') return;
    for (const k of Object.keys(OPTIONS)) {
      if (k in patch && OPTIONS[k].includes(patch[k])) this.cfg[k] = patch[k];
    }
    if (Array.isArray(patch.cats)) {
      const cats = Object.keys(CATEGORIES).filter((c) => patch.cats.includes(c));
      if (cats.length) this.cfg.cats = cats;
    }
    this.onChange(this);
  }

  /* ---------- سير الجولة ---------- */
  start() {
    if (this.phase !== 'lobby') return null;
    if (this.live.filter((p) => p.on).length < MIN_PLAYERS) return `تحتاجون ${MIN_PLAYERS} لاعبين على الأقل`;
    this.round = 0;
    this.final = null;
    for (const p of this.players) { p.score = 0; p.stats = { odd: 0, hits: 0, escapes: 0, framed: 0 }; }
    return this.nextRound();
  }

  nextRound() {
    const now = Date.now();
    this.players = this.players.filter((p) => !p.gone);
    const ready = this.players.filter((p) => p.on || now - p.seen < 30000);
    if (ready.length < MIN_PLAYERS) return `تحتاجون ${MIN_PLAYERS} لاعبين على الأقل`;
    for (const p of this.players) p.active = ready.includes(p);
    this.round++;

    const pair = this.choosePair();
    this.used.add(pair.id);
    const flip = chance(0.5);
    const odds = this.chooseOdds(ready);
    this.r = {
      pair, main: flip ? pair.b : pair.a, alt: flip ? pair.a : pair.b,
      odds: new Set(odds.map((p) => p.id)),
      answers: {}, drafts: {}, votes: {}, ready: new Set(),
      order: shuffle(ready).map((p) => p.id), shown: 0, starter: null, result: null,
    };
    this.r.starter = this.r.order[0];
    this.go('count', T.count);
    return null;
  }

  choosePair() {
    const { cats, level } = this.cfg;
    let want = +level;
    if (level === 'up') {
      const t = this.cfg.rounds === 1 ? 1 : (this.round - 1) / (this.cfg.rounds - 1);
      want = t < 0.3 ? 1 : t < 0.7 ? 2 : 3;
      if (chance(0.2)) want = Math.max(1, Math.min(3, want + (chance(0.5) ? 1 : -1)));
    }
    const pool = () => PAIRS.filter((p) => cats.includes(p.cat) && !this.used.has(p.id));
    let open = pool();
    if (!open.length) {
      for (const p of PAIRS) if (cats.includes(p.cat)) this.used.delete(p.id);
      open = pool();
    }
    for (let d = 0; d < 3; d++) {
      const near = open.filter((p) => Math.abs(p.diff - want) === d);
      if (!near.length) continue;
      // التصنيف أولاً ثم السؤال، حتى لا يطغى التصنيف الأكبر
      const cat = pick([...new Set(near.map((p) => p.cat))]);
      return pick(near.filter((p) => p.cat === cat));
    }
    return pick(open);
  }

  chooseOdds(ready) {
    const cap = oddCap(ready.length);
    let k;
    if (this.cfg.odd === 'x') {
      if (chance(0.15)) k = 0;
      else { const roll = randomInt(100); k = Math.min(cap, roll < 55 ? 1 : roll < 88 ? 2 : 3); }
    } else k = Math.min(cap, +this.cfg.odd);
    // عشوائي، مع ميل خفيف لمن لم يأتِ دوره كي لا يتكرر نفس الشخص كل مرة
    const bag = ready.slice(), out = [];
    while (out.length < k) {
      const w = bag.map((p) => 12 / (1 + p.stats.odd));
      let roll = randomInt(1e6) / 1e6 * w.reduce((a, b) => a + b, 0), i = 0;
      while (i < bag.length - 1 && (roll -= w[i]) > 0) i++;
      out.push(bag.splice(i, 1)[0]);
    }
    return out;
  }

  go(phase, ms) {
    this.phase = phase;
    this.endsAt = ms ? Date.now() + ms : 0;
    this.touched = Date.now();
    this.onChange(this);
  }

  /* من ننتظره: المتصلون، ومن انقطع منذ لحظات */
  waiting() {
    const now = Date.now();
    return this.active.filter((p) => !p.gone && (p.on || now - p.seen < T.offline));
  }

  progress() {
    const w = this.waiting();
    if (this.phase === 'answer' && w.every((p) => p.id in this.r.answers)) this.toReveal();
    else if (this.phase === 'discuss' && w.length && w.every((p) => this.r.ready.has(p.id))) this.toVote();
    else if (this.phase === 'vote' && w.every((p) => p.id in this.r.votes)) this.toResult();
  }

  tick(now) {
    if (this.fixHost()) this.onChange(this);
    if (this.endsAt) {
      const grace = this.phase === 'answer' || this.phase === 'vote' ? T.grace : 0;
      if (now >= this.endsAt + grace) return this.timeout();
    }
    this.progress();
  }

  timeout() {
    switch (this.phase) {
      case 'count': return this.go('answer', this.cfg.answer * 1000);
      case 'answer': return this.toReveal();
      case 'reveal':
        if (this.r.shown < this.r.order.length) { this.r.shown++; return this.go('reveal', T.eachReveal); }
        return this.toDiscuss();
      case 'discuss': return this.toVote();
      case 'vote': return this.toResult();
    }
  }

  toReveal() {
    for (const p of this.active) {
      // انتهى الوقت: نأخذ ما كتبه حتى لو لم يضغط إرسال
      if (!(p.id in this.r.answers)) this.r.answers[p.id] = this.r.drafts[p.id] || '';
    }
    if (this.cfg.reveal === 'all') { this.r.shown = this.r.order.length; return this.toDiscuss(); }
    this.r.shown = this.cfg.fog ? 1 : 0;
    this.go('reveal', this.cfg.fog ? T.eachReveal : T.firstReveal);
  }
  toDiscuss() {
    this.r.shown = this.r.order.length;
    const { talk } = this.cfg;
    const sec = talk === -1 ? 0 : talk || Math.max(75, this.active.length * 20);
    this.go('discuss', sec * 1000);
  }
  toVote() { this.go('vote', T.voteMs); }

  toResult() {
    const { odds, votes } = this.r;
    const surprise = this.cfg.odd === 'x';
    const crew = this.active.filter((p) => !odds.has(p.id));
    const voted = crew.filter((p) => votes[p.id]);
    const against = {};
    for (const p of this.active) against[p.id] = voted.filter((q) => votes[q.id].includes(p.id)).length;
    const caught = new Set([...odds].filter((id) => against[id] > 0 && against[id] * 2 >= voted.length));
    const allCaught = odds.size > 0 && caught.size === odds.size;
    const gain = {};
    for (const p of this.active) {
      let g = 0;
      if (odds.has(p.id)) {
        p.stats.odd++;
        if (!caught.has(p.id)) { g = against[p.id] === 0 ? 5 : 3; p.stats.escapes++; }
      } else {
        p.stats.framed += against[p.id];
        const v = votes[p.id];
        if (v) {
          if (odds.size === 0) g = v.length === 0 ? 3 : 0;
          else {
            const hits = v.filter((id) => odds.has(id)).length;
            p.stats.hits += hits;
            g = hits * (odds.size === 1 ? 2 : 1);
            if (surprise) g = Math.max(0, g - (v.length - hits));
          }
        }
        if (allCaught) g += 1;
      }
      gain[p.id] = g;
      p.score += g;
    }
    this.r.result = { odds: [...odds], caught: [...caught], against, gain };
    this.go('result', 0);
  }

  /* ---------- أوامر اللاعبين ---------- */
  checkAnswer(raw) {
    if (this.r.pair.type === 'p') return this.active.some((p) => p.id === raw) ? raw : '';
    let s = clean(raw, 40);
    if (this.r.pair.type === 'n') {
      s = s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\d]/g, '').slice(0, 5);
      if (s) s = String(+s);
    }
    return s;
  }
  draft(p, raw) {
    if (this.phase === 'answer' && p.active) this.r.drafts[p.id] = this.checkAnswer(raw);
  }
  answer(p, raw) {
    if (this.phase !== 'answer' || !p.active) return;
    const a = this.checkAnswer(raw);
    if (!a) return;
    this.r.answers[p.id] = a;
    this.progress();
    this.onChange(this);
  }
  edit(p) {
    if (this.phase !== 'answer' || !(p.id in this.r.answers)) return;
    this.r.drafts[p.id] = this.r.answers[p.id];
    delete this.r.answers[p.id];
    this.onChange(this);
  }
  ready(p) {
    if (this.phase !== 'discuss' || !p.active) return;
    if (this.r.ready.has(p.id)) this.r.ready.delete(p.id); else this.r.ready.add(p.id);
    this.progress();
    this.onChange(this);
  }
  voteRule() {
    const n = this.active.length;
    if (this.cfg.odd === 'x') return { min: 0, max: oddCap(n) };
    const k = this.r.odds.size;
    return { min: k, max: k };
  }
  vote(p, ids) {
    if (this.phase !== 'vote' || !p.active || !Array.isArray(ids)) return;
    const { min, max } = this.voteRule();
    const v = [...new Set(ids)].filter((id) => id !== p.id && this.active.some((q) => q.id === id));
    if (v.length < min || v.length > max) return;
    this.r.votes[p.id] = v;
    this.progress();
    this.onChange(this);
  }
  /* زر المضيف: ينقل اللعبة إلى الخطوة التالية */
  next() {
    switch (this.phase) {
      case 'lobby': return this.start();
      case 'reveal': this.toDiscuss(); return null;
      case 'discuss': this.toVote(); return null;
      case 'result':
        if (this.round >= this.cfg.rounds) { this.finish(); return null; }
        return this.nextRound();
      case 'final': this.toLobby(); return null;
    }
    return null;
  }
  finish() {
    if (this.phase === 'lobby' || this.phase === 'final') return;
    const best = (key) => {
      const top = Math.max(0, ...this.live.map((p) => p.stats[key]));
      return top ? { ids: this.live.filter((p) => p.stats[key] === top).map((p) => p.id), n: top } : null;
    };
    this.final = { hits: best('hits'), escapes: best('escapes'), framed: best('framed') };
    this.r = null;
    this.players = this.live;
    this.go('final', 0);
  }
  toLobby() {
    this.players = this.live;
    for (const p of this.players) p.active = false;
    this.r = null; this.final = null; this.round = 0;
    this.go('lobby', 0);
  }

  /* ---------- ما يراه كل لاعب ---------- */
  view(me) {
    const { phase, r } = this;
    const after = phase === 'result';
    const done = (p) => phase === 'answer' ? p.id in r.answers
      : phase === 'discuss' ? r.ready.has(p.id) : phase === 'vote' ? p.id in r.votes : false;
    const inRound = r && phase !== 'final';
    const s = {
      t: 'state', code: this.code, phase, round: this.round, cfg: this.cfg,
      left: this.endsAt ? Math.max(0, this.endsAt - Date.now()) : 0,
      me: { id: me.id, host: me.host, active: me.active },
      players: this.players.filter((p) => !p.gone || (inRound && p.active)).map((p) => ({
        id: p.id, name: p.name, color: p.color, on: p.on, host: p.host, score: p.score,
        active: p.active, done: inRound ? done(p) : false,
      })),
      cap: oddCap(inRound ? this.active.length : this.live.length),
    };
    if (phase === 'final') s.final = this.final;
    if (!inRound) return s;

    s.type = r.pair.type;
    if (me.active && phase !== 'count') s.me.q = r.odds.has(me.id) ? r.alt : r.main;
    if (phase === 'answer') s.me.answer = r.answers[me.id] ?? null;
    if (phase === 'vote') { s.me.vote = r.votes[me.id] ?? null; s.rule = this.voteRule(); }
    if (['reveal', 'discuss', 'vote', 'result'].includes(phase)) {
      if (!this.cfg.fog || after) s.main = r.main;
      s.order = r.order.length;
      s.answers = r.order.slice(0, r.shown).map((id) => ({
        id, a: r.pair.type === 'p' ? (this.byId(r.answers[id])?.name ?? '') : r.answers[id],
      }));
      s.starter = r.starter;
    }
    if (after) {
      s.alt = r.alt; s.pair = r.pair.id; s.diff = r.pair.diff;
      s.result = { ...r.result, votes: r.votes };
      s.last = this.round >= this.cfg.rounds;
    }
    return s;
  }
}

module.exports = { Room, OPTIONS, MIN_PLAYERS, MAX_PLAYERS, oddCap, T };
