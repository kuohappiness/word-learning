// 形近字：讀 data/lookalikes.json，整理成字卡的形近字區和形近字練習要用的樣子。
// 注音全部來自資料檔（資料檔的注音取自教育部辭典），這裡不產生任何注音。

let loading = null;

export function loadLooks(url = 'data/lookalikes.json') {
  if (!loading) {
    loading = fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((d) => { if (!d) loading = null; return d; });
  }
  return loading;
}

export const unitOf = (data, n) => (data && data.units.find((u) => u.unit === n)) || null;

// 這個字在形近字資料裡的那一組（同一個字在兩組時用第一組）
export function lookUnit(data, ch) {
  const c = data && data.chars[ch];
  return c ? unitOf(data, c.unit) : null;
}

// 一個字的摘要：第一個讀音、第一個有例詞的義項、第一個例詞。補充字只有讀音和例詞
export function brief(data, ch, unit = null) {
  const c = data.chars[ch];
  if (!c) {
    const r = unit && (unit.related || []).find((x) => x.char === ch);
    return { zhuyin: r ? r.zhuyin : null, gloss: '', word: r ? r.word : '' };
  }
  const r = c.readings[0];
  const s = r.senses.find((x) => x.words.length) || r.senses[0];
  return { zhuyin: r.zhuyin, gloss: s.gloss, word: s.words[0] ? s.words[0].w : '' };
}

// 某個詞在這個字的哪一個義項
export function glossOf(data, ch, word) {
  const c = data.chars[ch];
  if (!c) return null;
  for (const r of c.readings) for (const s of r.senses) if (s.words.some((w) => w.w === word)) return s.gloss;
  return null;
}

// 字卡的形近字區：整組列出（B 版），附上分辨方法
export function lookArea(data, ch) {
  const u = lookUnit(data, ch);
  if (!u) return null;
  return { unit: u.unit, tip: u.tip || '', tiles: u.chars.map((c) => ({ char: c, ...brief(data, c, u) })) };
}

// 答錯時記進錯題本的詞：組字題沒有詞，用答案字的第一個例詞
export function questionWord(data, q) {
  if (q.type === 'odd') return q.answer;
  if (q.type === 'build') return brief(data, q.answer).word || q.answer;
  return q.word;
}

// 把一題整理成畫面要用的樣子：加上選項（這一組的字），對不上的題目回傳 null
export function makeQuestion(data, u, p) {
  if (p.type === 'odd') {
    if (!p.items || p.items.length !== 4 || !p.items.some((it) => it.word === p.answer)) return null;
    const a = p.items.find((it) => it.word === p.answer);
    return { ...p, char: a.char, other: p.items.find((it) => it.word !== p.answer).char };
  }
  let options = u.chars.slice();
  if (p.type === 'fix') options = options.filter((c) => c !== p.wrong);
  if (!options.includes(p.answer)) options.push(p.answer); // 答案是補充字時（組字題）
  if (options.length < 2) return null;
  return { ...p, char: p.answer, options };
}

export function unitQuestions(data, n) {
  const u = unitOf(data, n);
  if (!u) return [];
  return u.practice.map((p) => makeQuestion(data, u, p)).filter(Boolean);
}

export function unitList(data) {
  return data.units.map((u) => ({ unit: u.unit, chars: u.chars, n: unitQuestions(data, u.unit).length })).filter((u) => u.n > 0);
}

// 錯題複習：把這個詞的這個字挖掉，從同一組的字裡選
export function reviewQuestion(data, word, answer, unit) {
  const u = unitOf(data, unit);
  if (!u || !word.includes(answer)) return null;
  const options = u.chars.includes(answer) ? u.chars.slice() : [...u.chars, answer];
  return { type: 'review', word, answer, char: answer, options };
}
