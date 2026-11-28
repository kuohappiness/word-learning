import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unitQuestions, unitList, reviewQuestion, makeQuestion, firstWord, polyChar } from '../js/poly.js';
import * as S from '../js/store.js';

// App 端怎麼把 data/polyphones.json 整理成字卡與讀音練習
const P = JSON.parse(readFileSync(new URL('../data/polyphones.json', import.meta.url)));

test('每一組都有題目，選項至少兩個且包含答案', () => {
  for (const u of unitList(P)) {

    for (const q of unitQuestions(P, u.unit)) {
      if (q.type === 'odd') {
        assert.equal(q.words.length, 4);
        assert.ok(q.words.includes(q.answer));
        const others = q.words.filter((w) => w !== q.answer).map((w) => q.readings[w]);
        assert.ok(others.every((z) => z && z === others[0]), `${q.char} 其他三個讀音不一致`);
        assert.notEqual(q.readings[q.answer], others[0]);
      } else {
        assert.ok(q.options.length >= 2, `${q.word} 只有一個選項`);
        assert.ok(q.options.includes(q.answer), `${q.word} 選項沒有答案`);
        assert.ok(q.word.includes(q.char));
      }
    }
  }
});

test('只有一個讀音可選的題目不出', () => {
  assert.equal(makeQuestion(P, { type: 'word', char: '播', word: '播種', answer: P.chars['播'].readings[0].zhuyin }), null);
});

test('答完的說明只用和答案同一個讀音的義項', () => {
  const q = unitQuestions(P, 1).find((x) => x.word === '便宜');
  assert.equal(q.answer, 'ㄆㄧㄢˊ');
  assert.equal(q.gloss, '價錢低');
});

test('錯題複習的多音字題目：同一個詞、同一個答案', () => {
  const q = reviewQuestion(P, '便', '便宜', 'ㄆㄧㄢˊ');
  assert.deepEqual(q.options, ['ㄅㄧㄢˋ', 'ㄆㄧㄢˊ']);
  assert.equal(q.answer, 'ㄆㄧㄢˊ');
});

test('朗讀鍵念每個讀音的第一個例詞', () => {
  assert.equal(firstWord(P.chars['便'].readings[1]), '便宜');
});

test('練習答錯會進錯題本並記下讀音；成績會存起來', () => {
  const st = S.load();
  S.recordPolyWrong(st, '便宜', '便', 'ㄆㄧㄢˊ');
  assert.deepEqual(st.words['便宜'].poly, { char: '便', answer: 'ㄆㄧㄢˊ' });
  assert.equal(st.words['便宜'].wrong, 1);
  S.setPolyScore(st, 1, 8, 10);
  assert.equal(st.poly[1].ok, 8);
});

test('整組都沒有多音字的不列出；單一讀音的字不用多音字版面', () => {
  assert.ok(unitList(P).every((u) => u.n > 0));
  assert.ok(!unitList(P).some((u) => u.unit === 72));
  assert.equal(polyChar(P, '播'), null);
  assert.ok(polyChar(P, '著'));
});
