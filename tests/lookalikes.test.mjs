import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// data/lookalikes.json 由 tools/build-lookalikes.py 產生。這裡再用 App 本身的辭典分片
// （data/revised/）檢查一次：注音只能來自辭典，練習題答案要對得上。
const L = JSON.parse(readFileSync(new URL('../data/lookalikes.json', import.meta.url)));
const shards = {};
const lookup = (w) => {
  const k = (w.codePointAt(0) % 256).toString(16).padStart(2, '0');
  shards[k] ??= JSON.parse(readFileSync(new URL(`../data/revised/${k}.json`, import.meta.url)));
  return (shards[k][w] || []).map((r) => r.b);
};

test('全書 1–73 單元都在，沒有缺漏或重複', () => {
  const nums = L.units.map((u) => u.unit);
  assert.deepEqual(nums, Array.from({ length: 73 }, (_, i) => i + 1));
  const files = readdirSync(new URL('../data/lookalikes/units/', import.meta.url)).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 73);
});

test('每個單元的字都有字條，字條的單元對得上', () => {
  for (const u of L.units) {
    assert.ok(u.chars.length >= 3, `第 ${u.unit} 單元字太少`);
    for (const ch of u.chars) {
      const c = L.chars[ch];
      assert.ok(c, `${ch} 沒有字條`);
      assert.ok(c.unit === u.unit || (c.also || []).includes(u.unit), `${ch} 的單元對不上`);
    }
  }
});

test('例詞有注音時，必須和辭典詞條一致', () => {
  for (const [ch, c] of Object.entries(L.chars)) {
    assert.ok(c.radical, `${ch} 沒有部首`);
    for (const r of c.readings) {
      for (const s of r.senses) {
        assert.ok(s.gloss, `${ch} 有義項沒有解釋`);
        for (const w of s.words) {
          assert.ok(w.w.includes(ch), `${ch} 的例詞「${w.w}」沒有這個字`);
          if (w.zhuyin == null || w.w.length === 1) continue;
          const dict = lookup(w.w);
          if (dict.length) assert.ok(dict.includes(w.zhuyin), `${w.w} ${w.zhuyin} 不在辭典`);
        }
      }
    }
  }
});

test('每組讀音都有辭典依據', () => {
  for (const [ch, c] of Object.entries(L.chars)) {
    const dict = lookup(ch);
    for (const r of c.readings) {
      if (r.zhuyin == null) continue;
      const ok = dict.includes(r.zhuyin) ||
        r.senses.some((s) => s.words.some((w) => w.zhuyin && w.zhuyin.split(' ')[[...w.w].indexOf(ch)] === r.zhuyin));
      assert.ok(ok, `${ch} ${r.zhuyin} 找不到辭典依據`);
    }
  }
});

test('練習題答案正確，而且在選項範圍裡', () => {
  for (const u of L.units) {
    assert.ok(u.practice.length >= 5, `第 ${u.unit} 單元練習題太少`);
    const pool = new Set([...u.chars, ...(u.related || []).map((r) => r.char)]);
    for (const q of u.practice) {
      assert.ok(q.answer, `第 ${u.unit} 單元有題目沒有答案`);
      if (q.type === 'odd') {
        assert.equal(q.items.length, 4);
        const odd = q.items.filter((it) => it.char !== q.items.find((x) => x.word !== q.answer).char);
        assert.equal(odd.length, 1, `第 ${u.unit} 單元「哪一個不同」不是剛好一個`);
        assert.equal(odd[0].word, q.answer);
        continue;
      }
      assert.ok(pool.has(q.answer), `第 ${u.unit} 單元答案 ${q.answer} 不在這組字裡`);
      if (q.type === 'build') { assert.ok(q.parts.length >= 2); continue; }
      assert.ok(q.word.includes(q.answer), `${q.word} 裡沒有 ${q.answer}`);
      if (q.type === 'fill' || q.type === 'fix') assert.ok(q.text.includes(q.word), `句子裡沒有「${q.word}」`);
      if (q.type === 'idiom') assert.ok(lookup(q.word).length > 0, `${q.word} 不在辭典`);
      if (q.type === 'fix') {
        assert.ok(pool.has(q.wrong) && q.wrong !== q.answer);
        assert.ok(q.shown.includes(q.word.replace(q.answer, q.wrong)));
        assert.equal(lookup(q.word.replace(q.answer, q.wrong)).length, 0, `錯的寫法也是辭典裡的詞`);
      }
    }
  }
});
