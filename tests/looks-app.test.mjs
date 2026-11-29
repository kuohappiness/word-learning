import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../js/looks.js';
import * as S from '../js/store.js';
import { lookQuestion, lookAreaHtml } from '../js/views.js';

// App 端怎麼把 data/lookalikes.json 整理成字卡的形近字區與形近字練習
const D = JSON.parse(readFileSync(new URL('../data/lookalikes.json', import.meta.url)));

test('73 組都有題目，選項包含答案、改錯字的選項不含錯字', () => {
  const list = L.unitList(D);
  assert.equal(list.length, 73);
  for (const u of list) {
    for (const q of L.unitQuestions(D, u.unit)) {
      if (q.type === 'odd') { assert.ok(q.char && q.other && q.char !== q.other); continue; }
      assert.ok(q.options.includes(q.answer), `第 ${u.unit} 組 ${q.word || q.parts} 選項沒有答案`);
      assert.ok(q.options.length >= 2);
      if (q.type === 'fix') assert.ok(!q.options.includes(q.wrong));
    }
  }
});

test('字卡的形近字區：整組列出，讀音來自資料，附分辨方法', () => {
  const a = L.lookArea(D, '待');
  assert.equal(a.unit, 17);
  assert.ok(a.tiles.some((t) => t.char === '待' && t.zhuyin === 'ㄉㄞˋ'));
  assert.ok(a.tip.length > 10);
  const html = lookAreaHtml(a, '待', { zhuyin: true });
  assert.ok(html.includes('分辨方法'));
  assert.ok(html.includes('aria-current="true"'));
  assert.equal(L.lookArea(D, '我'), null);
});

test('答錯記進錯題本，複習時從同一組的字裡選', () => {
  const state = { words: {}, looks: {} };
  S.recordLookWrong(state, '主持', '持', 55);
  assert.deepEqual(state.words['主持'].look, { char: '持', unit: 55 });
  const q = L.reviewQuestion(D, '主持', '持', 55);
  assert.equal(q.answer, '持');
  assert.ok(q.options.includes('待') && q.options.includes('持'));
  S.setLookScore(state, 55, 9, 11);
  assert.equal(state.looks[55].ok, 9);
});

test('改錯字：先點錯字才出現選項，答完顯示正確的字', () => {
  const q = L.unitQuestions(D, 55).find((x) => x.type === 'fix');
  const before = lookQuestion(q, { picked: null, step: 0 }, { word: q.word });
  assert.ok(before.includes('data-act="lpTap"'));
  assert.ok(!before.includes('data-act="lpPick"'));
  const at = q.text.indexOf(q.word) + q.word.indexOf(q.answer);
  const after = lookQuestion(q, { picked: q.answer, step: 1, tap: at, found: true }, { word: q.word, gloss: L.glossOf(D, q.answer, q.word) });
  assert.ok(after.includes('答對了'));
  const missed = lookQuestion(q, { picked: q.answer, step: 1, tap: 0, found: false }, { word: q.word });
  assert.ok(missed.includes('再想想'));
});

test('組字題答錯時，錯題本記答案字的第一個例詞', () => {
  const q = L.unitQuestions(D, 34).find((x) => x.type === 'build');
  const w = L.questionWord(D, q);
  assert.ok(w.includes(q.answer));
});
