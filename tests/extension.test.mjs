import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../js/store.js';
import { extHtml, challengeHtml } from '../js/views.js';

// 延伸挑戰：詞語卡下方的字格、達標規則、挑戰貼紙
test('答對八成以上才算達標', () => {
  assert.equal(S.challengePassed(10, 12), true);
  assert.equal(S.challengePassed(9, 12), false);
  assert.equal(S.challengePassed(8, 10), true);
  assert.equal(S.challengePassed(0, 0), false);
});

test('每一組只給一次挑戰貼紙，先給還沒拿過的', () => {
  const state = { stickers: {}, chal: {} };
  const ids = new Set();
  for (let u = 1; u <= S.CHALLENGE_STICKERS.length; u++) {
    const s = S.awardChallenge(state, S.challengeKey('poly', u), () => 0);
    ids.add(s.id);
  }
  assert.equal(ids.size, S.CHALLENGE_STICKERS.length);
  assert.equal(S.awardChallenge(state, S.challengeKey('poly', 1)), null);
  assert.equal(S.challengeOwned(state).length, S.CHALLENGE_STICKERS.length);
  // 全部拿過之後，新的一組還是給一張（重複）
  assert.ok(S.awardChallenge(state, S.challengeKey('look', 5)));
});

test('詞語卡的延伸挑戰：每個字一格，連到帶著原詞的字卡', () => {
  const entry = { word: '行動', zhuyin: { readings: [{ bopomofo: 'ㄒㄧㄥˊ ㄉㄨㄥˋ' }] } };
  const html = extHtml(entry, [{ char: '行', index: 0, kinds: ['poly', 'look'], done: true }, { char: '動', index: 1, kinds: ['look'], done: false }], { zhuyin: true });
  assert.ok(html.includes('延伸挑戰'));
  assert.ok(html.includes(`href="#/w/${encodeURIComponent('行')}/${encodeURIComponent('行動')}"`));
  assert.ok(html.includes('讀音・形近字'));
  assert.equal((html.match(/做過了/g) || []).length, 1);
  assert.equal(extHtml(entry, [], { zhuyin: true }), '');
});

test('練完的獎勵區：拿到、拿過、還沒達標', () => {
  assert.ok(challengeHtml({ got: 'explore', owned: 1 }).includes('探險糰糰'));
  assert.ok(challengeHtml({ had: true }).includes('已經拿過'));
  assert.ok(challengeHtml({ passed: false }).includes('八成'));
  assert.equal(challengeHtml(null), '');
});
