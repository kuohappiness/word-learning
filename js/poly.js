// 多音字：讀 data/polyphones.json，整理成字卡和讀音練習要用的樣子。
// 注音全部來自資料檔（資料檔的注音取自教育部辭典），這裡不產生任何注音。

let loading = null;

// 瀏覽器裡用 fetch 載入一次；測試時可以直接把資料傳給下面的函式
export function loadPoly(url = 'data/polyphones.json') {
  if (!loading) {
    loading = fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((d) => { if (!d) loading = null; return d; });
  }
  return loading;
}

// 這個字在哪一個讀音、哪一個義項裡有這個詞
export function findWord(data, ch, word) {
  const c = data && data.chars[ch];
  if (!c) return null;
  for (const r of c.readings) {
    for (const s of r.senses) {
      if (s.words.some((w) => w.w === word)) return { zhuyin: r.zhuyin, gloss: s.gloss };
    }
  }
  return null;
}

// 每個讀音的第一個例詞：朗讀鍵念這個詞，才念得出這個讀音
export function firstWord(reading) {
  for (const s of reading.senses) if (s.words.length) return s.words[0].w;
  return '';
}

// 把一題整理成畫面要用的樣子；只有一個讀音可選的題目回傳 null（沒有練習的意義）
export function makeQuestion(data, p) {
  const c = data.chars[p.char];
  if (!c) return null;
  if (p.type === 'odd') {
    // 四個詞的讀音由產生資料的程式從辭典取出（readings）；舊資料沒有時才從義項裡找
    const readings = {};
    for (const w of p.words) readings[w] = (p.readings && p.readings[w]) || (findWord(data, p.char, w) || {}).zhuyin || null;
    const others = p.words.filter((w) => w !== p.answer).map((w) => readings[w]);
    // 答案的讀音要和其他三個不同、其他三個要相同，對不上就不出這題
    if (!readings[p.answer] || others.some((z) => !z || z !== others[0]) || readings[p.answer] === others[0]) return null;
    return { ...p, readings };
  }
  const options = p.options && p.options.length ? p.options : c.readings.map((r) => r.zhuyin).filter(Boolean);
  if (options.length < 2 || !options.includes(p.answer)) return null;
  const hit = findWord(data, p.char, p.word);
  return { ...p, options, gloss: hit && hit.zhuyin === p.answer ? hit.gloss : null };
}

export function unitQuestions(data, unit) {
  const u = data && data.units.find((x) => x.unit === unit);
  if (!u) return [];
  return u.practice.map((p) => makeQuestion(data, p)).filter(Boolean);
}

// 錯題複習：用「這個詞的這個字怎麼讀」再考一次
export function reviewQuestion(data, ch, word, answer) {
  return makeQuestion(data, { type: 'word', char: ch, word, answer });
}

// 組別列表：照辭典改正後整組都沒有多音字的（例如第 72 組）不列出
export function unitList(data) {
  return data.units
    .map((u) => ({ unit: u.unit, chars: u.chars, n: unitQuestions(data, u.unit).length }))
    .filter((u) => u.n > 0);
}

// 字卡要不要用多音字的版面：辭典裡至少兩個讀音才算
export function polyChar(data, ch) {
  const c = data && data.chars[ch];
  return c && c.readings.length >= 2 ? c : null;
}

// 題目裡要考的詞（找出讀音不同的題目，考的是答案那個詞）
export const questionWord = (q) => (q.type === 'odd' ? q.answer : q.word);
