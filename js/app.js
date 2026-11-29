// 主程式：路由、事件、朗讀。畫面在 views.js，資料在 store.js。
import * as V from './views.js';
import * as S from './store.js';
import { fetchEntry, fetchQuiz, fetchFeedback, modeOf } from './api.js';
import { providerOf, hasQuiz, dropSentencesWithoutWord } from './engine.js';
import { loadPoly, unitQuestions, unitList, reviewQuestion, questionWord, polyChar } from './poly.js';
import * as L from './looks.js';

const cfg = window.WL_CONFIG || {};
const app = document.getElementById('app');
const tabbar = document.getElementById('tabbar');
const toastEl = document.getElementById('toast');

const WORD_TYPES = ['char', 'word', 'idiom'];
const CJK = /^[㐀-䶿一-鿿豈-﫿]{1,12}$/;
const enc = encodeURIComponent;

let state = S.load();
S.save(state);
let session = null; // 目前這個字詞的小測驗進度
let rs = null; // 錯題複習進度
let filter = null; // 錯題複習的篩選條件
let current = null; // 目前畫面用到的字詞內容
let pp = null; // 多音字讀音練習的進度
let polyData = null; // data/polyphones.json，載入一次
let lookData = null; // data/lookalikes.json，載入一次
let lp = null; // 形近字練習的進度
let lastHash = null;

const shuffle = (a) => {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
};

function persist() { S.save(state); }

// worker / direct / demo，見 api.js
const mode = () => modeOf(cfg, state.settings);

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => toastEl.classList.remove('show'), 2000);
}

function paint(html, tab = null, theme = '') {
  app.innerHTML = html;
  document.body.classList.toggle('notab', !tab);
  document.body.dataset.theme = theme;
  tabbar.querySelectorAll('.tab').forEach((a) => {
    const on = a.dataset.tab === tab;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (location.hash !== lastHash) {
    lastHash = location.hash;
    window.scrollTo(0, 0);
  }
}

function speak(text) {
  if (!('speechSynthesis' in window) || !text) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-TW';
  u.rate = 0.9;
  const voice = synth.getVoices().find((v) => /zh[-_]TW/i.test(v.lang));
  if (voice) u.voice = voice;
  synth.speak(u);
}

function normalize(s) {
  const w = String(s || '').replace(/\s+/g, '');
  return CJK.test(w) ? w : '';
}

function needsSetup() {
  return !state.settings.age || (mode() === 'worker' && !state.settings.invite);
}

// ───────── 取得字詞內容（先看本機，再問 Worker）─────────
async function withEntry(word, cb) {
  const age = state.settings.age;
  const cached = (current && current.word === word && current.age === age) ? current : dropSentencesWithoutWord(S.entryGet(word, age));
  if (cached) {
    current = cached;
    cb(cached);
    return;
  }
  const myHash = location.hash;
  paint(V.viewLoading());
  // 查完辭典就先把大字和注音放上去，AI 寫好再換成完整的學習卡
  const onDict = (dict) => {
    if (location.hash !== myHash) return;
    const rs = (dict && dict.readings) || [];
    // 單一個字有好幾個讀音時先不標，等學習卡列出每個讀音
    const zy = rs.length && ([...word].length > 1 || rs.length === 1) ? rs[0].bopomofo : '';
    paint(V.viewLoading({ word, zhuyin: state.settings.zhuyin ? zy : '' }));
  };
  let entry;
  try {
    entry = await fetchEntry(word, state.settings, cfg, onDict);
  } catch (e) {
    if (location.hash === myHash) paint(V.viewError(e.code || 'network', word));
    return;
  }
  if (entry && WORD_TYPES.includes(entry.type)) {
    entry.age = entry.age || age;
    S.entrySet(word, age, entry);
    current = entry;
    prepareQuiz(entry).catch(() => {}); // 孩子看學習卡的時候，在背景出小測驗
  }
  if (location.hash === myHash) cb(entry);
}

// ───────── 小測驗在背景準備（直接模式）─────────
const quizJobs = new Map();
const canMakeQuiz = () => mode() === 'direct';

function prepareQuiz(entry) {
  if (hasQuiz(entry)) return Promise.resolve(entry);
  if (!canMakeQuiz()) return Promise.reject(new Error('no quiz'));
  const age = entry.age || state.settings.age;
  const key = `${age}|${entry.word}`;
  if (!quizJobs.has(key)) {
    const job = fetchQuiz(entry, state.settings, cfg)
      .then((quiz) => {
        Object.assign(entry, quiz);
        S.entrySet(entry.word, age, entry);
        quizJobs.delete(key);
        return entry;
      })
      .catch((e) => {
        quizJobs.delete(key);
        throw e;
      });
    quizJobs.set(key, job);
  }
  return quizJobs.get(key);
}

// 需要小測驗的畫面：小測驗還沒好就先顯示「出題中」，好了再畫
function withQuiz(word, cb) {
  withEntry(word, (entry) => {
    if (!WORD_TYPES.includes(entry.type)) { location.replace(`#/w/${enc(word)}`); return; }
    if (hasQuiz(entry)) { cb(entry); return; }
    if (!canMakeQuiz()) { location.replace(`#/w/${enc(word)}`); return; }
    const myHash = location.hash;
    paint(V.viewQuizLoading(entry));
    prepareQuiz(entry)
      .then(() => { if (location.hash === myHash) cb(entry); })
      .catch((e) => { if (location.hash === myHash) paint(V.viewError(e.code || 'server', word)); });
  });
}

function pickItems(entry, attempt) {
  const qc = entry.quiz_compare;
  if (!qc || !Array.isArray(qc.items) || !Array.isArray(qc.pair)) return [];
  const [A, B] = qc.pair;
  const as = qc.items.filter((i) => i.answer === A);
  const bs = qc.items.filter((i) => i.answer === B);
  if (!as.length || !bs.length) return qc.items.length >= 2 ? qc.items.slice(0, 2) : [];
  return shuffle([as[attempt % as.length], bs[attempt % bs.length]]);
}

function ensureSession(entry) {
  if (session && session.word === entry.word) return session;
  session = {
    word: entry.word,
    q1: null,
    q1Order: shuffle(['c', 'w']),
    attempt: 0,
    q2: [],
    q2Items: pickItems(entry, 0),
    mistake: false,
    rewarded: false,
    sticker: null,
    illus: null,
    wrongItem: 0,
    moreOpen: false,
    more: null,
    writeText: '',
    writeFb: null,
    writeBusy: false,
  };
  return session;
}

// ───────── 路由 ─────────
function routeHome() {
  paint(V.viewHome({ demo: mode() === 'demo', due: S.dueToday(state) }), 'home');
}

function routeSetup() {
  if (!needsSetup()) { location.replace('#/'); return; }
  paint(V.viewSetup({ worker: mode() === 'worker' }));
}

// 多音字一律先用本機的多音字資料（注音來自辭典）畫出字卡，不用等 AI；
// AI 的學習卡（形近字、小測驗）在背景準備，好了再補上
async function withPoly(word) {
  if ([...word].length !== 1) return null;
  polyData = polyData || await loadPoly();
  return polyChar(polyData, word);
}

// 單一字在形近字資料裡有沒有一組；有就用資料畫形近字區，取代 AI 寫的
async function withLooks(word) {
  if ([...word].length !== 1) return null;
  lookData = lookData || await L.loadLooks();
  return lookData ? L.lookArea(lookData, word) : null;
}

// 延伸挑戰：詞裡哪些字有整理好的練習（多音字讀音練習、形近字練習）
async function extItems(word) {
  const chars = [...word];
  if (chars.length < 2) return [];
  [polyData, lookData] = await Promise.all([polyData || loadPoly(), lookData || L.loadLooks()]);
  const seen = new Set();
  const out = [];
  chars.forEach((ch, index) => {
    if (seen.has(ch)) return;
    seen.add(ch);
    const units = {};
    const p = polyChar(polyData, ch);
    if (p && unitQuestions(polyData, p.unit).length) units.poly = p.unit;
    const l = lookData && L.lookUnit(lookData, ch);
    if (l && L.unitQuestions(lookData, l.unit).length) units.look = l.unit;
    const kinds = Object.keys(units);
    if (!kinds.length) return;
    const doneKinds = kinds.filter((k) => state.chal && state.chal[S.challengeKey(k, units[k])]);
    out.push({ char: ch, index, kinds, doneKinds, done: doneKinds.length === kinds.length });
  });
  return out;
}

// 練完時檢查延伸挑戰：從詞語卡進來的才算。答錯的再練一次後，用整組的總題數重新算
function checkChallenge(run, kind) {
  if (!run.ext || run.chal && (run.chal.got || run.chal.had)) return;
  const ok = run.total - run.misses.length;
  if (!S.challengePassed(ok, run.total)) { run.chal = { passed: false }; return; }
  const key = S.challengeKey(kind, run.unit);
  const s = S.awardChallenge(state, key);
  persist();
  run.chal = s ? { got: s.id, owned: S.challengeOwned(state).length } : { had: true };
}

function routePolyChar(ch, poly, looks = null, from = null) {
  const age = state.settings.age;
  const myHash = location.hash;
  const draw = (entry) => {
    if (location.hash !== myHash) return;
    paint(V.viewPolyChar({ ch, poly, entry, looks, from, settings: state.settings, canQuiz: !!entry && (hasQuiz(entry) || canMakeQuiz()) }), 'home');
  };
  const cached = (current && current.word === ch && current.age === age) ? current : dropSentencesWithoutWord(S.entryGet(ch, age));
  S.touchWord(state, ch, 'char');
  persist();
  draw(cached);
  if (cached || mode() === 'demo') return;
  fetchEntry(ch, state.settings, cfg, () => {})
    .then((entry) => {
      if (!entry || entry.type !== 'char') return;
      entry.age = entry.age || age;
      S.entrySet(ch, age, entry);
      current = entry;
      prepareQuiz(entry).catch(() => {});
      draw(entry);
    })
    .catch(() => {}); // 連不上 AI 也沒關係，讀音區已經完整
}

// from：從哪個詞語卡的延伸挑戰點進來（字卡的返回鍵回到那個詞）
async function routeCard(word, from = null) {
  const [poly, looks] = await Promise.all([withPoly(word), withLooks(word)]);
  if (poly) { routePolyChar(word, poly, looks, from); return; }
  const myHash = location.hash;
  withEntry(word, async (entry) => {
    if (!WORD_TYPES.includes(entry.type)) { paint(V.viewNotWord(entry, word)); return; }
    S.touchWord(state, entry.word, entry.type);
    persist();
    const ext = entry.type === 'char' ? [] : await extItems(entry.word).catch(() => []);
    if (location.hash !== myHash) return;
    paint(V.viewCard({ entry, ext, from, looks: entry.type === 'char' ? looks : null, settings: state.settings, canQuiz: hasQuiz(entry) || canMakeQuiz() }));
  });
}

function routeQ1(word) {
  withQuiz(word, (entry) => {
    ensureSession(entry);
    const nextHref = session.q2Items.length === 2
      ? `#/q2/${enc(word)}`
      : (session.q1 === 'c' ? `#/ok/${enc(word)}` : `#/w/${enc(word)}`);
    paint(V.viewQuiz1({ entry, session, nextHref }));
  });
}

function routeQ2(word) {
  withQuiz(word, (entry) => {
    ensureSession(entry);
    if (session.q2Items.length !== 2) { location.replace(`#/q1/${enc(word)}`); return; }
    paint(V.viewQuiz2({ entry, session }));
  });
}

function routeOk(word) {
  withQuiz(word, (entry) => {
    ensureSession(entry);
    if (!session.rewarded) {
      session.rewarded = true;
      const isNew = S.recordLearned(state, entry.word);
      if (isNew) session.sticker = S.awardSticker(state).id;
      session.illus = session.sticker || S.STICKERS[Math.floor(Math.random() * S.STICKERS.length)].id;
      persist();
    }
    paint(V.viewCorrect({ entry, session, state }), null, 'celebrate');
  });
}

function routeNg(word) {
  withQuiz(word, (entry) => {
    ensureSession(entry);
    if (session.q2Items.length !== 2) { location.replace(`#/w/${enc(word)}`); return; }
    paint(V.viewWrong({ entry, session }));
  });
}

function routeWrite(word) {
  withEntry(word, (entry) => {
    ensureSession(entry);
    paint(V.viewWrite({ entry, session }));
  });
}

function routeReview() {
  if (!filter) {
    filter = { from: S.earliestSeen(state), to: S.today(), scope: 'wrong', stars: [1, 2, 3], count: 10 };
  }
  paint(V.viewReview({ f: filter, list: S.filterForReview(state, filter), polyUnits: polyData ? unitList(polyData).length : 0, lookUnits: lookData ? L.unitList(lookData).length : 0 }), 'review');
  if (!polyData) loadPoly().then((d) => { if (d) { polyData = d; if (location.hash === '#/review') routeReview(); } });
  if (!lookData) L.loadLooks().then((d) => { if (d) { lookData = d; if (location.hash === '#/review') routeReview(); } });
}

// ───────── 形近字練習 ─────────
async function routeLookList() {
  lookData = lookData || await L.loadLooks();
  if (!lookData) { paint(V.viewError('network', '')); return; }
  paint(V.viewLookList({ list: L.unitList(lookData), scores: state.looks || {} }), 'review');
}

// 答完的說明要用的詞和意思
function lookInfo(q) {
  if (q.type === 'odd') return { word: q.answer, gloss: L.glossOf(lookData, q.char, q.answer) };
  const word = q.type === 'build' ? L.brief(lookData, q.answer).word : q.word;
  return { word, gloss: word ? L.glossOf(lookData, q.answer, word) : null };
}

async function routeLook(unitStr, from, ext = null) {
  const unit = Number(unitStr);
  lookData = lookData || await L.loadLooks();
  if (!lookData) { paint(V.viewError('network', '')); return; }
  if (!lp || lp.unit !== unit || (lp.from || null) !== (from || null) || (lp.ext || null) !== (ext || null)) {
    const qs = L.unitQuestions(lookData, unit);
    if (!qs.length) { location.replace('#/ll'); return; }
    const back = from ? `#/w/${enc(from)}${ext ? `/${enc(ext)}` : ''}` : '#/ll';
    lp = { unit, from: from || null, ext: ext || null, back, qs, total: qs.length, i: 0, st: { picked: null, step: 0 }, misses: [], saved: false };
  }
  if (lp.i >= lp.qs.length) {
    if (!lp.saved && !lp.retry) {
      lp.saved = true;
      S.setLookScore(state, unit, lp.qs.length - lp.misses.length, lp.qs.length);
      persist();
    }
    checkChallenge(lp, 'look');
    paint(V.viewLookDone({ lp }));
    return;
  }
  paint(V.viewLook({ lp, info: lookInfo(lp.qs[lp.i]) }));
}

// ───────── 多音字讀音練習 ─────────
async function routePolyList() {
  polyData = polyData || await loadPoly();
  if (!polyData) { paint(V.viewError('network', '')); return; }
  paint(V.viewPolyList({ list: unitList(polyData), scores: state.poly || {} }), 'review');
}

async function routePractice(unitStr, from, ext = null) {
  const unit = Number(unitStr);
  polyData = polyData || await loadPoly();
  if (!polyData) { paint(V.viewError('network', '')); return; }
  if (!pp || pp.unit !== unit || (pp.from || null) !== (from || null) || (pp.ext || null) !== (ext || null)) {
    const qs = unitQuestions(polyData, unit);
    if (!qs.length) { location.replace('#/pl'); return; }
    const back = from ? `#/w/${enc(from)}${ext ? `/${enc(ext)}` : ''}` : '#/pl';
    pp = { unit, from: from || null, ext: ext || null, back, qs, total: qs.length, i: 0, picked: null, misses: [], saved: false };
  }
  if (pp.i >= pp.qs.length) {
    if (!pp.saved && !pp.retry) {
      pp.saved = true;
      S.setPolyScore(state, unit, pp.qs.length - pp.misses.length, pp.qs.length);
      persist();
    }
    checkChallenge(pp, 'poly');
    paint(V.viewPracticeDone({ pp }));
    return;
  }
  paint(V.viewPractice({ pp }));
}

function routeReviewQ() {
  if (!rs) { location.replace('#/review'); return; }
  if (rs.i >= rs.list.length) { paint(V.viewReviewDone({ rs }), 'review'); return; }
  const word = rs.list[rs.i];
  const skip = () => { rs.i += 1; rs.picked = null; routeReviewQ(); };
  const rec = state.words[word];
  if (rec && rec.look && !rec.poly) {
    const ask = (d) => {
      const q = d && L.reviewQuestion(d, word, rec.look.char, rec.look.unit);
      if (!q) { skip(); return; }
      if (!rs.lq || rs.lq.word !== word) rs.lq = q;
      paint(V.viewReviewLook({ q: rs.lq, rs, info: { word, gloss: L.glossOf(d, q.answer, word) } }));
    };
    if (lookData) ask(lookData); else L.loadLooks().then((d) => { lookData = d; if (location.hash === '#/rq' && rs.list[rs.i] === word) ask(d); });
    return;
  }
  if (rec && rec.poly) {
    const ask = (d) => {
      const q = d && reviewQuestion(d, rec.poly.char, word, rec.poly.answer);
      if (!q) { skip(); return; }
      if (!rs.pq || rs.pq.word !== word) rs.pq = q;
      paint(V.viewReviewPoly({ q: rs.pq, rs }));
    };
    if (polyData) ask(polyData); else loadPoly().then((d) => { polyData = d; if (location.hash === '#/rq' && rs.list[rs.i] === word) ask(d); });
    return;
  }
  withEntry(word, (entry) => {
    if (!WORD_TYPES.includes(entry.type)) { skip(); return; }
    if (hasQuiz(entry)) { paint(V.viewReviewQ({ entry, rs })); return; }
    if (!canMakeQuiz()) { skip(); return; }
    paint(V.viewQuizLoading(entry));
    prepareQuiz(entry)
      .then(() => { if (location.hash === '#/rq' && rs.list[rs.i] === word) paint(V.viewReviewQ({ entry, rs })); })
      .catch(() => { if (location.hash === '#/rq' && rs.list[rs.i] === word) skip(); });
  });
}

function routeMe() {
  paint(V.viewMe({ state, mode: mode() }), 'me');
}

const routes = [
  [/^#\/?$/, routeHome],
  [/^#\/setup$/, routeSetup],
  [/^#\/w\/([^/]+)(?:\/([^/]+))?$/, routeCard],
  [/^#\/q1\/(.+)$/, routeQ1],
  [/^#\/q2\/(.+)$/, routeQ2],
  [/^#\/ok\/(.+)$/, routeOk],
  [/^#\/ng\/(.+)$/, routeNg],
  [/^#\/write\/(.+)$/, routeWrite],
  [/^#\/review$/, routeReview],
  [/^#\/rq$/, routeReviewQ],
  [/^#\/me$/, routeMe],
  [/^#\/pl$/, routePolyList],
  [/^#\/pp\/(\d+)(?:\/([^/]+)(?:\/([^/]+))?)?$/, routePractice],
  [/^#\/ll$/, routeLookList],
  [/^#\/lp\/(\d+)(?:\/([^/]+)(?:\/([^/]+))?)?$/, routeLook],
];

function render() {
  const hash = location.hash || '#/';
  if (needsSetup() && hash !== '#/setup') { location.replace('#/setup'); return; }
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (m) {
      const args = m.slice(1).map((s) => {
        if (s == null) return null;
        try { return decodeURIComponent(s); } catch { return s; }
      });
      fn(...args);
      return;
    }
  }
  location.replace('#/');
}

function startReview(list) {
  rs = { list, i: 0, picked: null, order: shuffle(['c', 'w']), results: [] };
  if (location.hash === '#/rq') render(); else location.hash = '#/rq';
}

// ───────── 點擊 ─────────
const actions = {
  pick1(el) {
    if (!session || session.q1) return;
    session.q1 = el.dataset.k;
    if (session.q1 === 'w') {
      S.recordWrong(state, session.word);
      session.mistake = true;
      persist();
    }
    render();
  },
  pick2(el) {
    session.q2[Number(el.dataset.i)] = el.dataset.v;
    render();
  },
  submit2() {
    const bad = session.q2Items.findIndex((it, i) => session.q2[i] !== it.answer);
    if (bad === -1) {
      location.hash = `#/ok/${enc(session.word)}`;
      return;
    }
    session.wrongItem = bad;
    session.mistake = true;
    session.moreOpen = false;
    session.more = null;
    S.recordWrong(state, session.word);
    persist();
    location.hash = `#/ng/${enc(session.word)}`;
  },
  retry2() {
    session.attempt += 1;
    session.q2Items = pickItems(current, session.attempt);
    session.q2 = [];
    location.hash = `#/q2/${enc(session.word)}`;
  },
  toggleMore() {
    session.moreOpen = !session.moreOpen;
    render();
  },
  more(el) {
    session.more = el.dataset.k;
    render();
  },
  rate(el) {
    S.setStars(state, session.word, Number(el.dataset.n));
    persist();
    render();
  },
  startDue() {
    const list = S.dueToday(state).map((w) => w.word);
    if (list.length) startReview(list);
  },
  startReview() {
    const list = S.filterForReview(state, filter).map((w) => w.word);
    const n = filter.count === 'all' ? list.length : Math.min(list.length, filter.count);
    if (n) startReview(list.slice(0, n));
  },
  rfScope(el) {
    filter.scope = el.dataset.v;
    render();
  },
  rfStar(el) {
    const n = Number(el.dataset.v);
    const has = filter.stars.includes(n);
    if (has && filter.stars.length === 1) return; // 至少留一個
    filter.stars = has ? filter.stars.filter((x) => x !== n) : [...filter.stars, n].sort();
    render();
  },
  rfCount(el) {
    filter.count = el.dataset.v === 'all' ? 'all' : Number(el.dataset.v);
    render();
  },
  rpick(el) {
    if (!rs || rs.picked) return;
    rs.picked = el.dataset.k;
    const ok = rs.picked === 'c';
    const w = S.recordReview(state, rs.list[rs.i], ok);
    rs.results.push({ word: rs.list[rs.i], ok, graduated: w.graduated });
    persist();
    render();
  },
  rppick(el) {
    if (!rs || rs.picked || !rs.pq) return;
    rs.ppPicked = el.dataset.v;
    const ok = rs.ppPicked === rs.pq.answer;
    rs.picked = ok ? 'c' : 'w';
    const w = S.recordReview(state, rs.list[rs.i], ok);
    rs.results.push({ word: rs.list[rs.i], ok, graduated: w.graduated });
    persist();
    render();
  },
  toggleReading(el) {
    const open = el.getAttribute('aria-expanded') !== 'true';
    el.setAttribute('aria-expanded', String(open));
    const body = document.getElementById(el.getAttribute('aria-controls'));
    if (body) body.hidden = !open;
  },
  ppPick(el) {
    if (!pp || pp.picked != null) return;
    const q = pp.qs[pp.i];
    pp.picked = el.dataset.v;
    if (pp.picked !== q.answer) {
      pp.misses.push({ q, picked: pp.picked });
      const answer = q.type === 'odd' ? q.readings[q.answer] : q.answer;
      S.recordPolyWrong(state, questionWord(q), q.char, answer);
      persist();
    }
    render();
  },
  lpTap(el) {
    if (!lp || lp.st.step !== 0) return;
    const q = lp.qs[lp.i];
    const at = q.text.indexOf(q.word) + q.word.indexOf(q.answer);
    const k = Number(el.dataset.k);
    lp.st = { ...lp.st, step: 1, tap: k, found: k === at };
    render();
  },
  lpPick(el) {
    if (!lp || lp.st.picked != null) return;
    const q = lp.qs[lp.i];
    const picked = el.dataset.v;
    lp.st = { ...lp.st, picked };
    // 改錯字沒找到錯字的位置也算錯
    const wrong = picked !== q.answer || (q.type === 'fix' && !lp.st.found);
    if (wrong) {
      const word = L.questionWord(lookData, q);
      lp.misses.push({ q, picked, word });
      S.recordLookWrong(state, word, q.char, lp.unit);
      persist();
    }
    render();
  },
  lpNext() {
    if (!lp) return;
    lp.i += 1;
    lp.st = { picked: null, step: 0 };
    render();
  },
  lpRetry() {
    if (!lp || !lp.misses.length) return;
    lp = { ...lp, qs: lp.misses.map((m) => m.q), i: 0, st: { picked: null, step: 0 }, misses: [], retry: true };
    render();
  },
  rlpick(el) {
    if (!rs || rs.picked || !rs.lq) return;
    rs.lkPicked = el.dataset.v;
    const ok = rs.lkPicked === rs.lq.answer;
    rs.picked = ok ? 'c' : 'w';
    const w = S.recordReview(state, rs.list[rs.i], ok);
    rs.results.push({ word: rs.list[rs.i], ok, graduated: w.graduated });
    persist();
    render();
  },
  ppNext() {
    if (!pp) return;
    pp.i += 1;
    pp.picked = null;
    render();
  },
  ppRetry() {
    if (!pp || !pp.misses.length) return;
    pp = { ...pp, qs: pp.misses.map((m) => m.q), i: 0, picked: null, misses: [], retry: true };
    render();
  },
  rnext() {
    rs.i += 1;
    rs.picked = null;
    rs.ppPicked = null;
    rs.pq = null;
    rs.lkPicked = null;
    rs.lq = null;
    rs.order = shuffle(['c', 'w']);
    render();
  },
  setAge(el) {
    state.settings.age = el.dataset.v;
    persist();
    current = null;
    toast('已更新年紀，之後查的字詞會照新的年紀解釋');
    render();
  },
  retry() {
    current = null;
    render();
  },
};

document.addEventListener('click', (e) => {
  const sp = e.target.closest('[data-speak]');
  if (sp) { speak(sp.dataset.speak); return; }
  const el = e.target.closest('[data-act]');
  if (!el || !actions[el.dataset.act]) return;
  e.preventDefault();
  actions[el.dataset.act](el);
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset && t.dataset.filter && filter) {
    filter[t.dataset.filter] = t.value;
    render();
  }
  if (t.id === 'zy') {
    state.settings.zhuyin = t.checked;
    persist();
  }
});

document.addEventListener('submit', async (e) => {
  const form = e.target;
  const kind = form.dataset.form;
  if (!kind) return;
  e.preventDefault();

  if (kind === 'search') {
    const word = normalize(form.q.value);
    if (!word) { toast(V.errorText('bad_word')); return; }
    location.hash = `#/w/${enc(word)}`;
  }

  if (kind === 'setup') {
    const picked = form.querySelector('input[name=age]:checked');
    if (!picked) { toast('請先選年紀'); return; }
    if (mode() === 'worker') {
      const inv = form.invite.value.trim();
      if (!inv) { toast('請輸入邀請碼'); return; }
      state.settings.invite = inv;
    } else if (form.apikey && form.apikey.value.trim()) {
      state.settings.apiKey = form.apikey.value.trim();
    }
    state.settings.age = picked.value;
    persist();
    location.hash = '#/';
  }

  if (kind === 'invite') {
    state.settings.invite = form.invite.value.trim();
    persist();
    toast('已儲存邀請碼');
  }

  if (kind === 'apikey') {
    state.settings.apiKey = form.apikey.value.trim();
    persist();
    current = null;
    toast(state.settings.apiKey ? `已儲存 ${providerOf(state.settings.apiKey) === 'openai' ? 'OpenAI' : 'Claude'} 金鑰` : '已清除 API 金鑰，回到試用模式');
    render();
  }

  if (kind === 'write' && session) {
    const text = form.s.value.trim();
    if (!text || session.writeBusy) return;
    session.writeText = text;
    session.writeBusy = true;
    session.writeFb = null;
    render();
    try {
      session.writeFb = await fetchFeedback(session.word, text, state.settings, cfg);
    } catch (err) {
      toast(V.errorText(err.code || 'network'));
    }
    session.writeBusy = false;
    if (location.hash.startsWith('#/write/')) render();
  }
});

window.addEventListener('hashchange', render);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

render();
