'use strict';
/* «سؤالك غير»: الأغلبية على سؤال، والمختلف على سؤال قريب منه ولا يدري */
const { CATEGORIES, PAIRS } = require('./questions');
const { chance, clean } = require('./core');

const T = { count: 3500, firstReveal: 4000, eachReveal: 3200 };

function checkAnswer(g, raw) {
  const { type } = g.r.pair;
  if (type === 'p') return g.active.some((p) => p.id === raw) ? raw : '';
  let s = clean(raw, 40);
  if (type === 'n') {
    s = s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\d]/g, '').slice(0, 5);
    if (s) s = String(+s);
  }
  return s;
}
function toReveal(g) {
  for (const p of g.active) {
    // انتهى الوقت: نأخذ ما كتبه حتى لو لم يضغط إرسال
    if (!(p.id in g.r.answers)) g.r.answers[p.id] = g.r.drafts[p.id] || '';
  }
  if (g.cfg.reveal === 'all') return toDiscuss(g);
  g.r.shown = g.cfg.fog ? 1 : 0;
  g.go('reveal', g.cfg.fog ? T.eachReveal : T.firstReveal);
}
function toDiscuss(g) { g.r.shown = g.r.order.length; g.toDiscuss(); }

module.exports = {
  topics: CATEGORIES,
  bank: PAIRS,
  options: {
    odd: ['1', '2', '3', 'x'],              // x = مفاجأة: من صفر إلى الحد الأقصى
    answer: [10, 15, 20, 30, 45],
    talk: [0, 60, 120, 180, 300, -1],       // 0 = حسب عدد اللاعبين ، -1 = بلا وقت
    rounds: [3, 5, 7, 10, 15],
    level: ['up', '1', '2', '3'],
    reveal: ['one', 'all'],
    fog: [false, true],
  },
  defaults: () => ({
    odd: '1', answer: 20, talk: 0, rounds: 5, level: 'up', reveal: 'one', fog: false,
    cats: Object.keys(CATEGORIES),
  }),

  begin(g) {
    const pair = g.draw(PAIRS), flip = chance(0.5);
    Object.assign(g.r, {
      pair, main: flip ? pair.b : pair.a, alt: flip ? pair.a : pair.b,
      answers: {}, drafts: {}, shown: 0, starter: g.r.order[0],
    });
    g.go('count', T.count);
  },
  progress(g, w) { if (g.phase === 'answer' && w.every((p) => p.id in g.r.answers)) toReveal(g); },
  timeout(g) {
    if (g.phase === 'count') g.go('answer', g.cfg.answer * 1000);
    else if (g.phase === 'answer') toReveal(g);
    else if (g.phase === 'reveal') {
      if (g.r.shown < g.r.order.length) { g.r.shown++; g.go('reveal', T.eachReveal); } else toDiscuss(g);
    }
  },
  skip(g) { if (g.phase === 'reveal') toDiscuss(g); },
  talkMs: (g) => (g.cfg.talk === -1 ? 0 : g.cfg.talk || Math.max(75, g.active.length * 20)) * 1000,
  voted(g) { const t = g.tally(); g.toResult({ ...t, gain: g.score(t) }); },
  done: (g, p) => g.phase === 'answer' && p.id in g.r.answers,

  actions: {
    draft(g, p, v) { if (g.phase === 'answer') g.r.drafts[p.id] = checkAnswer(g, v); },
    answer(g, p, v) {
      if (g.phase !== 'answer') return;
      const a = checkAnswer(g, v);
      if (!a) return;
      g.r.answers[p.id] = a;
      g.progress();
      g.onChange(g);
    },
    edit(g, p) {
      if (g.phase !== 'answer' || !(p.id in g.r.answers)) return;
      g.r.drafts[p.id] = g.r.answers[p.id];
      delete g.r.answers[p.id];
      g.onChange(g);
    },
  },

  view(g, me, s) {
    const { r, phase } = g, after = phase === 'result';
    s.type = r.pair.type;
    if (me.active && phase !== 'count') s.me.q = r.odds.has(me.id) ? r.alt : r.main;
    if (phase === 'answer') s.me.answer = r.answers[me.id] ?? null;
    if (['reveal', 'discuss', 'vote', 'result'].includes(phase)) {
      if (!g.cfg.fog || after) s.main = r.main;
      s.answers = r.order.slice(0, r.shown).map((id) => ({
        id, a: r.pair.type === 'p' ? (g.byId(r.answers[id])?.name ?? '') : r.answers[id],
      }));
      s.starter = r.starter;
    }
    if (after) { s.alt = r.alt; s.used = r.pair.id; }
  },
};
