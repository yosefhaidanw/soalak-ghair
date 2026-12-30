'use strict';
/*
  أساس الغرفة المشترك بين اللعبتين: اللاعبون، المضيف، الوقت، التصويت، النقاط.
  لا يعتمد على Node، لأن وضع «هاتف واحد» يشغّل الملف نفسه داخل المتصفح.
  قواعد كل لعبة في quiz.js و salfa.js.
*/
const MIN_PLAYERS = 3;
const MAX_PLAYERS = 16;
const COLORS = 16;
const T = { voteMs: 45000, grace: 900, offline: 12000 };

/* ---------- أدوات ---------- */
const randomInt = (n) => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % n;
const randomHex = (bytes) => [...globalThis.crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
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
const newStats = () => ({ odd: 0, hits: 0, escapes: 0, framed: 0, steals: 0 });

class Room {
  constructor(code, onChange, games, game) {
    this.code = code;
    this.onChange = onChange;
    this.games = games;
    this.players = [];
    this.cfgs = {};
    for (const k of Object.keys(games)) this.cfgs[k] = games[k].defaults();
    this.game = Object.hasOwn(games, game) ? game : Object.keys(games)[0];
    this.local = false;      // هاتف واحد يدور: لا وقت على الشاشات السرية
    this.used = new Set();
    this.phase = 'lobby';
    this.round = 0;
    this.endsAt = 0;
    this.r = null;
    this.final = null;
    this.touched = Date.now();
  }
  get rules() { return this.games[this.game]; }
  get cfg() { return this.cfgs[this.game]; }
  /* بصمة اللحظة: يرسلها الهاتف مع زر «التالي» فلا تقفز ضغطة متأخرة خطوتين */
  get at() { return `${this.game}.${this.phase}.${this.round}.${this.r?.turn ?? 0}`; }

  /* ---------- اللاعبون ---------- */
  add(name) {
    name = clean(name, 14);
    if (!name) return { error: 'اكتب اسمك أولاً' };
    const same = this.players.find((p) => p.name === name && !p.gone);
    if (same) {
      if (same.on) return { error: 'هذا الاسم موجود في الغرفة، اختر اسماً آخر' };
      same.token = randomHex(12);   // عاد من متصفح آخر بنفس الاسم
      return { player: same };
    }
    if (this.players.length >= MAX_PLAYERS) return { error: `الغرفة ممتلئة (${MAX_PLAYERS} لاعباً)` };
    const taken = new Set(this.players.map((p) => p.color));
    let color = 0;
    while (taken.has(color) && color < COLORS - 1) color++;
    const p = {
      id: randomHex(4), token: randomHex(12),
      name, color, on: true, seen: Date.now(), host: !this.players.some((q) => q.host),
      active: false, gone: false, score: 0, stats: newStats(),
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
  setGame(game) {
    if (this.phase !== 'lobby' || !Object.hasOwn(this.games, game)) return;
    this.game = game;
    this.onChange(this);
  }
  configure(patch) {
    if (this.phase !== 'lobby' || !patch || typeof patch !== 'object') return;
    const { options, topics } = this.rules;
    for (const k of Object.keys(options)) {
      if (k in patch && options[k].includes(patch[k])) this.cfg[k] = patch[k];
    }
    if (Array.isArray(patch.cats)) {
      const cats = Object.keys(topics).filter((c) => patch.cats.includes(c));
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
    for (const p of this.players) { p.score = 0; p.stats = newStats(); }
    return this.nextRound();
  }
  nextRound() {
    const now = Date.now();
    this.players = this.players.filter((p) => !p.gone);
    const ready = this.players.filter((p) => p.on || now - p.seen < 30000);
    if (ready.length < MIN_PLAYERS) return `تحتاجون ${MIN_PLAYERS} لاعبين على الأقل`;
    for (const p of this.players) p.active = ready.includes(p);
    this.round++;
    this.r = {
      odds: new Set(this.chooseOdds(ready).map((p) => p.id)),
      order: shuffle(ready).map((p) => p.id),
      votes: {}, ready: new Set(), result: null,
    };
    this.rules.begin(this);
    return null;
  }

  /* سؤال أو كلمة لم تُستخدم، حسب التصنيفات والصعوبة */
  draw(bank) {
    const { cats, level, rounds } = this.cfg;
    let want = +level;
    if (level === 'up') {
      const t = (this.round - 1) / Math.max(1, rounds - 1);
      want = t < 0.3 ? 1 : t < 0.7 ? 2 : 3;
      if (chance(0.2)) want = Math.max(1, Math.min(3, want + (chance(0.5) ? 1 : -1)));
    }
    const pool = () => bank.filter((p) => cats.includes(p.cat) && !this.used.has(p.id));
    let open = pool();
    if (!open.length) {
      for (const p of bank) if (cats.includes(p.cat)) this.used.delete(p.id);
      open = pool();
    }
    let item = null;
    for (let d = 0; d < 3 && !item; d++) {
      const near = open.filter((p) => Math.abs(p.diff - want) === d);
      if (!near.length) continue;
      // التصنيف أولاً ثم السؤال، حتى لا يطغى التصنيف الأكبر
      const cat = pick([...new Set(near.map((p) => p.cat))]);
      item = pick(near.filter((p) => p.cat === cat));
    }
    item ??= pick(open);
    this.used.add(item.id);
    return item;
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
    if (this.phase === 'discuss' && w.length && w.every((p) => this.r.ready.has(p.id))) this.toVote();
    else if (this.phase === 'vote' && w.every((p) => p.id in this.r.votes)) this.rules.voted(this);
    else if (this.r) this.rules.progress(this, w);
  }
  tick(now) {
    if (this.fixHost()) this.onChange(this);
    if (this.endsAt) {
      const grace = ['answer', 'vote', 'guess'].includes(this.phase) ? T.grace : 0;
      if (now >= this.endsAt + grace) {
        if (this.phase === 'discuss') return this.toVote();
        if (this.phase === 'vote') return this.rules.voted(this);
        return this.rules.timeout(this);
      }
    }
    this.progress();
  }
  toDiscuss() {
    this.r.ready.clear();
    this.go('discuss', this.rules.talkMs(this));
  }
  toVote() { this.go('vote', this.local ? 0 : T.voteMs); }

  /* ينكشف من شكّ فيه نصف المصوّتين من الأغلبية أو أكثر */
  tally() {
    const { odds, votes } = this.r;
    const voted = this.active.filter((p) => !odds.has(p.id) && votes[p.id]);
    const against = {};
    for (const p of this.active) against[p.id] = voted.filter((q) => votes[q.id].includes(p.id)).length;
    const caught = [...odds].filter((id) => against[id] > 0 && against[id] * 2 >= voted.length);
    return { against, caught };
  }
  /* stolen: من خمّنوا الكلمة بعد أن انكشفوا (برا السالفة فقط) */
  score({ against, caught, stolen = [] }) {
    const { odds, votes } = this.r;
    const surprise = this.cfg.odd === 'x';
    const allCaught = odds.size > 0 && caught.length === odds.size && !stolen.length;
    const gain = {};
    for (const p of this.active) {
      let g = 0;
      if (odds.has(p.id)) {
        if (!caught.includes(p.id)) { g = against[p.id] === 0 ? 5 : 3; p.stats.escapes++; }
        else if (stolen.includes(p.id)) g = 2;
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
    }
    return gain;
  }
  toResult(result) {
    for (const p of this.active) {
      p.score += result.gain[p.id];
      if (this.r.odds.has(p.id)) p.stats.odd++;
      if (result.stolen?.includes(p.id)) p.stats.steals++;
    }
    this.r.result = { odds: [...this.r.odds], ...result };
    this.go('result', 0);
  }

  /* ---------- أوامر اللاعبين ---------- */
  act(p, type, v) {
    if (type === 'ready') return this.ready(p);
    if (type === 'vote') return this.vote(p, v);
    if (Object.hasOwn(this.rules.actions, type) && this.r && p.active) this.rules.actions[type](this, p, v);
  }
  ready(p) {
    if (!p.active) return;
    if (this.phase === 'discuss') {
      if (this.r.ready.has(p.id)) this.r.ready.delete(p.id); else this.r.ready.add(p.id);
    } else if (this.phase === 'deal') this.r.ready.add(p.id);
    else return;
    this.progress();
    this.onChange(this);
  }
  voteRule() {
    if (this.cfg.odd === 'x') return { min: 0, max: oddCap(this.active.length) };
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
      case 'discuss': this.toVote(); return null;
      case 'result':
        if (this.round >= this.cfg.rounds) { this.finish(); return null; }
        return this.nextRound();
      case 'final': this.toLobby(); return null;
      default: this.rules.skip(this); return null;
    }
  }
  finish() {
    if (this.phase === 'lobby' || this.phase === 'final') return;
    const best = (key) => {
      const top = Math.max(0, ...this.live.map((p) => p.stats[key]));
      return top ? { ids: this.live.filter((p) => p.stats[key] === top).map((p) => p.id), n: top } : null;
    };
    this.final = {};
    for (const k of ['hits', 'escapes', 'framed', 'steals']) this.final[k] = best(k);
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
    const inRound = r && phase !== 'final';
    const done = (p) => ['discuss', 'deal'].includes(phase) ? r.ready.has(p.id)
      : phase === 'vote' ? p.id in r.votes : this.rules.done(this, p);
    const s = {
      t: 'state', game: this.game, code: this.code, phase, at: this.at, round: this.round, cfg: this.cfg,
      left: this.endsAt ? Math.max(0, this.endsAt - Date.now()) : 0,
      me: { id: me.id, host: me.host, active: me.active },
      players: this.players.filter((p) => !p.gone || (inRound && p.active)).map((p) => ({
        id: p.id, name: p.name, color: p.color, on: p.on, host: p.host, score: p.score,
        active: p.active, done: inRound ? !!done(p) : false,
      })),
      cap: oddCap(inRound ? this.active.length : this.live.length),
    };
    if (phase === 'final') s.final = this.final;
    if (!inRound) return s;
    if (phase === 'vote') { s.me.vote = r.votes[me.id] ?? null; s.rule = this.voteRule(); }
    if (phase === 'result') {
      s.result = { ...r.result, votes: r.votes };
      s.last = this.round >= this.cfg.rounds;
    }
    this.rules.view(this, me, s);
    return s;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, oddCap, T, randomInt, pick, shuffle, chance, clean };
