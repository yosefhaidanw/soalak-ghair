'use strict';
/*
  «برا السالفة»: الكل يعرف الكلمة إلا من هو برا السالفة.
  بطاقة سرية، ثم كل لاعب يسأل لاعباً ويُسأل مرة في كل دورة، ثم نقاش وتصويت،
  ومن ينكشف له فرصة أخيرة: يختار الكلمة من ثمانية خيارات متقاربة.
*/
const { TOPICS, IDEAS, GENERAL, WORDS } = require('./words');
const { pick, shuffle } = require('./core');

const T = { deal: 40000, guess: 30000 };
const EARLY_WIN = 4, EARLY_LOSS = 2;

/*
  دورة أسئلة: حلقة واحدة تمر على الجميع، فيسأل كل لاعب مرة ويُسأل مرة.
  من سُئل يسأل بعده، ولا يرد السؤال على من سأله، ونتجنب تكرار الثنائيات.
*/
function lap(g) {
  const { r } = g, ids = g.waiting().map((p) => p.id);
  if (ids.length < 2) return;
  const last = r.turns.at(-1);
  const asked = new Set(r.turns.map((t) => t.from + t.to));
  let best = null, cost = Infinity;
  for (let i = 0; i < 60 && cost > 0; i++) {
    let ring = shuffle(ids);
    if (last && ids.includes(last.to)) { const k = ring.indexOf(last.to); ring = [...ring.slice(k), ...ring.slice(0, k)]; }
    const turns = ring.map((from, k) => ({ from, to: ring[(k + 1) % ring.length] }));
    let c = turns.filter((t) => asked.has(t.from + t.to)).length * 2;
    if (last && turns[0].from === last.to && turns[0].to === last.from) c += 3;
    if (c < cost) { cost = c; best = turns; }
  }
  r.turns.push(...best);
}
function toTurn(g) {
  const { r } = g, here = new Set(g.waiting().map((p) => p.id));
  while (r.turn < r.turns.length && !(here.has(r.turns[r.turn].from) && here.has(r.turns[r.turn].to))) r.turn++;
  if (r.turn >= r.turns.length) return g.toDiscuss();
  g.go('ask', g.cfg.turn === -1 ? 0 : g.cfg.turn * 1000);
}
function toAsk(g) {
  for (let i = 0; i < g.cfg.laps; i++) lap(g);
  toTurn(g);
}
/* ثمانية خيارات: الأقرب للكلمة أولاً، ثم من الفئة نفسها */
function options(g) {
  const { word, decoy } = g.r;
  const same = shuffle(WORDS.filter((w) => w.cat === word.cat && w !== word && w !== decoy));
  const near = same.filter((w) => w.group === word.group).slice(0, 4);
  return shuffle([word, ...near, ...same.filter((w) => !near.includes(w))].slice(0, 8)).map((w) => w.w);
}
function toGuess(g, caught) {
  g.r.caught = caught;
  g.r.options = options(g);
  g.go('guess', g.local ? 0 : T.guess);
}
/* من هو برا السالفة وحده يستطيع أن يوقف اللعب ويخمّن، ما دام يعرف أنه برا وأنه وحده */
const canEarly = (g) => !g.cfg.blind && g.cfg.odd !== 'x' && g.r.odds.size === 1;

function settle(g) {
  const { r } = g;
  const stolen = r.caught.filter((id) => r.guesses[id] === r.word.w);
  if (r.early) {
    const right = stolen.length > 0, gain = {};
    for (const p of g.active) gain[p.id] = r.odds.has(p.id) ? (right ? EARLY_WIN : 0) : (right ? 0 : EARLY_LOSS);
    const against = Object.fromEntries(g.active.map((p) => [p.id, 0]));
    return g.toResult({ against, caught: r.caught, stolen, gain, early: true });
  }
  const t = { ...g.tally(), stolen };
  g.toResult({ ...t, gain: g.score(t) });
}

module.exports = {
  topics: TOPICS,
  bank: WORDS,
  options: {
    odd: ['1', '2', '3', 'x'],
    laps: [1, 2, 3],
    turn: [30, 45, 60, 90, -1],
    talk: [30, 60, 120, 180, -1],
    rounds: [3, 5, 7, 10, 15],
    level: ['up', '1', '2', '3'],
    blind: [false, true],                   // الغافل: يأخذ كلمة قريبة ولا يدري أنه برا
    hint: [true, false],                    // هل يعرف برا السالفة نوع الكلمة
  },
  defaults: () => ({
    odd: '1', laps: 2, turn: 60, talk: 60, rounds: 5, level: 'up', blind: false, hint: true,
    cats: Object.keys(TOPICS),
  }),

  begin(g) {
    const word = g.draw(WORDS);
    const near = WORDS.filter((w) => w.cat === word.cat && w.group === word.group && w !== word);
    const vague = !g.cfg.hint && !g.cfg.blind;   // أسئلة الفئة تفضح الفئة، فنكتفي بالعامة
    Object.assign(g.r, {
      word, decoy: g.cfg.blind ? pick(near) : null,
      ideas: vague ? shuffle(GENERAL) : [...shuffle([...IDEAS[word.cat], ...shuffle(GENERAL).slice(0, 6)]), ...shuffle(GENERAL)],
      turns: [], turn: 0, caught: [], guesses: {}, options: null, early: null,
    });
    g.go('deal', g.local ? 0 : T.deal);
  },
  progress(g, w) {
    const { r } = g;
    if (g.phase === 'deal' && w.length && w.every((p) => r.ready.has(p.id))) toAsk(g);
    else if (g.phase === 'ask') {
      const t = r.turns[r.turn], here = (id) => w.some((p) => p.id === id);
      if (w.length && !(here(t.from) && here(t.to))) toTurn(g);
    } else if (g.phase === 'guess' && r.caught.every((id) => id in r.guesses || !w.some((p) => p.id === id))) settle(g);
  },
  timeout(g) {
    if (g.phase === 'deal') toAsk(g);
    else if (g.phase === 'ask') { g.r.turn++; toTurn(g); } else if (g.phase === 'guess') settle(g);
  },
  skip(g) { if (g.phase === 'ask') g.toDiscuss(); },
  talkMs: (g) => (g.cfg.talk === -1 ? 0 : g.cfg.talk * 1000),
  voted(g) { const { caught } = g.tally(); if (caught.length) toGuess(g, caught); else settle(g); },
  done: (g, p) => g.phase === 'guess' && p.id in g.r.guesses,

  actions: {
    /* السائل أو المجيب أو المضيف */
    asked(g, p, at) {
      if (g.phase !== 'ask' || at !== g.at) return;
      const t = g.r.turns[g.r.turn];
      if (p.id !== t.from && p.id !== t.to && !p.host) return;
      g.r.turn++;
      toTurn(g);
    },
    more(g, p) {
      if (g.phase !== 'discuss' || !p.host) return;
      lap(g);
      toTurn(g);
    },
    early(g, p) {
      if (!['ask', 'discuss'].includes(g.phase) || !g.r.odds.has(p.id) || !canEarly(g)) return;
      g.r.early = p.id;
      toGuess(g, [p.id]);
    },
    guess(g, p, v) {
      if (g.phase !== 'guess' || !g.r.caught.includes(p.id) || p.id in g.r.guesses || !g.r.options.includes(v)) return;
      g.r.guesses[p.id] = v;
      g.progress();
      g.onChange(g);
    },
  },

  view(g, me, s) {
    const { r, phase } = g, out = r.odds.has(me.id);
    if (me.active && phase !== 'result') {
      const cat = TOPICS[r.word.cat];
      s.me.card = out && !g.cfg.blind ? { out: true, cat: g.cfg.hint ? cat : null, early: canEarly(g) }
        : { out: false, cat, word: out ? r.decoy.w : r.word.w };
    }
    if (phase === 'ask') {
      s.turn = { ...r.turns[r.turn], n: r.turn + 1, of: r.turns.length };
      if (s.turn.from === me.id) s.me.ideas = [0, 1, 2, 3].map((i) => r.ideas[(r.turn * 4 + i) % r.ideas.length]);
    }
    if (phase === 'guess') {
      s.caught = r.caught; s.options = r.options; s.early = !!r.early;
      s.me.guess = r.guesses[me.id] ?? null;
    }
    if (phase === 'result') {
      s.cat = TOPICS[r.word.cat]; s.word = r.word.w; s.decoy = r.decoy?.w ?? null;
      s.guesses = r.guesses; s.used = r.word.id;
    }
  },
};
