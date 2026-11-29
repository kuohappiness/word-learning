#!/usr/bin/env python3
"""把形近字單元資料（data/lookalikes/units/*.json）對照教育部《重編國語辭典修訂本》，
產生 App 用的 data/lookalikes.json 與給人核對的 data/lookalikes/REVIEW.md。

用法：python3 tools/build-lookalikes.py <dict-revised.json>

原則（和多音字相同）
- 注音只取自辭典。每個字的讀音先看例詞在辭典裡的讀法；單元檔裡的 "book" 是書上標的讀音，只拿來比對。
- 部首也和辭典比對，不一致時列進 REVIEW.md。
- 練習題的答案寫在單元檔（就是被挖空的那個字），程式檢查題目本身站得住：
  字真的在詞裡、詞真的在句子裡、改錯字題換上的錯字不是另一個正確的詞……
"""
import importlib.util, json, os, re, sys, glob
from collections import OrderedDict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UNITS = os.path.join(ROOT, 'data', 'lookalikes', 'units')
OUT_JSON = os.path.join(ROOT, 'data', 'lookalikes.json')
OUT_MD = os.path.join(ROOT, 'data', 'lookalikes', 'REVIEW.md')

_spec = importlib.util.spec_from_file_location('poly', os.path.join(ROOT, 'tools', 'build-polyphones.py'))
poly = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(poly)


class Dict(poly.Dict):
    def __init__(self, path):
        super().__init__(path)
        self.radical = {}
        for e in json.load(open(path, encoding='utf-8')):
            t = e.get('title', '')
            if len(t) == 1 and e.get('radical'):
                self.radical[t] = e['radical'].strip()

    def has(self, word):
        return word in self.idx


def load_units():
    units = []
    for p in sorted(glob.glob(os.path.join(UNITS, '*.json'))):
        u = json.load(open(p, encoding='utf-8'), object_pairs_hook=OrderedDict)
        u['_file'] = os.path.relpath(p, ROOT)
        units.append(u)
    return units


def word_zhuyin(D, w, ch, prefer=None, aliases=None):
    """回傳 (這個字在詞裡的讀音, 整個詞的注音, 說明)。"""
    if len(w) == 1:
        return None, None, '單字'
    syl, full, how = poly.resolve(D, w, ch, prefer=prefer, aliases=aliases)
    if syl is None and how == '辭典查不到':
        # 辭典沒收這個詞或短語：這個字在辭典只有一個讀音時，就用那個讀音（整詞不標注音）
        only = [r['b'] for r in D.char_readings(ch) if not r['variant']]
        if len(only) == 1:
            return only[0], None, '單一讀音'
    return syl, full, how


def char_zhuyin(D, ch):
    """單獨顯示一個字時用的讀音：辭典第一個不是又讀的讀音。"""
    rs = [r for r in D.char_readings(ch) if not r['variant']]
    return rs[0]['b'] if rs else None


def build(D, units):
    app = {'chars': OrderedDict(), 'units': []}
    review, issues = [], []

    def issue(u, kind, ch, text):
        issues.append({'unit': u['unit'], 'kind': kind, 'char': ch, 'text': text})

    for u in units:
        al = u.get('aliases')
        chars = list(u['chars'].keys())
        ru = {'unit': u['unit'], 'page': u['page'], 'chars': [], 'related': [], 'practice': [],
              'skipped': u.get('skipped', []), 'tip': u.get('tip')}
        for ch, c in u['chars'].items():
            dr = D.char_readings(ch)
            dict_bs = [r['b'] for r in dr]
            rad = D.radical.get(ch)
            rc = {'char': ch, 'radical': c['radical'], 'dict_radical': rad, 'groups': []}
            if rad and rad != c['radical']:
                issue(u, '部首不同', ch, f'書上「{c["radical"]}」部，辭典「{rad}」部（App 用辭典的）')
            app_groups = []
            for g in c['readings']:
                B = g['book']
                rg = {'book': B, 'in_dict': B in dict_bs, 'senses': [],
                      'dict_defs': next((r['defs'] for r in dr if r['b'] == B), [])}
                derived, app_senses, attested = set(), [], 0
                for s in g['senses']:
                    rs = {'gloss': s['gloss'], 'note': s.get('note'), 'words': []}
                    app_words = []
                    for w in s['words']:
                        if ch not in w:
                            issue(u, '例詞', ch, f'「{w}」裡沒有「{ch}」')
                            continue
                        syl, full, how = word_zhuyin(D, w, ch, prefer=B, aliases=al)
                        st = 'missing' if syl is None else (poly.same_reading(syl, B) or 'conflict')
                        if st == 'conflict':
                            derived.add(syl)
                            issue(u, '讀音不同', ch, f'「{w}」書上標 {B}，辭典讀 {syl}')
                        elif st == 'missing' and len(w) > 1:
                            issue(u, '辭典查不到', ch, f'「{w}」：{how}')
                        if how == '單一讀音':
                            st = 'phrase' if st != 'conflict' else st
                        if st in ('ok', 'neutral') and full:
                            attested += 1
                        rs['words'].append({'w': w, 'zhuyin': full, 'status': st})
                        if st != 'conflict':
                            app_words.append({'w': w, 'zhuyin': full})
                    rg['senses'].append(rs)
                    if app_words or not s['words']:
                        sense = {'gloss': s['gloss']}
                        if s.get('note'):
                            sense['note'] = s['note']
                        sense['words'] = app_words
                        app_senses.append(sense)
                if rg['in_dict']:
                    shown = B
                elif len(derived) == 1:
                    shown = derived.pop()
                elif not derived and attested:
                    shown = B  # 單字條目沒列這個音（例如「台」只寫「臺的異體字」），但辭典詞條讀這個音
                else:
                    shown = None
                if not rg['in_dict'] and shown == B:
                    issue(u, '讀音提醒', ch, f'辭典「{ch}」字條沒列 {B}，例詞在辭典讀 {B}，App 照例詞顯示')
                elif not rg['in_dict']:
                    issue(u, '讀音不在辭典', ch, f'書上讀音 {B} 不在辭典「{ch}」字的讀音裡（辭典：{"、".join(dict_bs) or "無"}）'
                          + (f'；App 改顯示 {shown}' if shown else '；App 不顯示注音'))
                rg['shown'] = shown
                rc['groups'].append(rg)
                if app_senses:
                    app_groups.append({'zhuyin': shown, 'senses': app_senses})
            ru['chars'].append(rc)
            entry = {'unit': u['unit'], 'radical': rad or c['radical'], 'readings': app_groups}
            if ch in app['chars']:
                app['chars'][ch].setdefault('also', []).append(u['unit'])
            else:
                app['chars'][ch] = entry

        # 補充框裡的其他形近字
        app_related = []
        for r in u.get('related', []):
            ch, w = r['char'], r['word']
            syl, full, how = word_zhuyin(D, w, ch, aliases=al) if len(w) > 1 else (char_zhuyin(D, ch), None, '單字')
            if ch not in w:
                issue(u, '補充形近字', ch, f'「{w}」裡沒有「{ch}」')
            elif syl is None:
                issue(u, '補充形近字', ch, f'「{w}」：{how}')
            ru['related'].append({'char': ch, 'word': w, 'zhuyin': syl, 'word_zhuyin': full})
            app_related.append({'char': ch, 'zhuyin': syl, 'word': w})

        pool = set(chars) | {r['char'] for r in u.get('related', [])}
        app_unit = OrderedDict([('unit', u['unit']), ('chars', chars)])
        if u.get('tip'):
            app_unit['tip'] = u['tip']
        if app_related:
            app_unit['related'] = app_related
        app_unit['practice'] = []
        for i, q in enumerate(u.get('practice', []), 1):
            t = q['type']
            rq = dict(q, n=i, problem=None)
            ch, w = q.get('char'), q.get('word')
            item = OrderedDict([('type', t)])
            if t in ('fill', 'idiom', 'fix'):
                if ch not in pool:
                    rq['problem'] = f'答案「{ch}」不是這一組的字'
                elif ch not in w:
                    rq['problem'] = f'「{w}」裡沒有「{ch}」'
                elif t != 'idiom' and (q.get('text') or '').count(w) != 1:
                    rq['problem'] = f'句子裡「{w}」要剛好出現一次'
                elif t == 'idiom' and not D.has(w):
                    rq['problem'] = f'辭典沒有「{w}」'
                elif t == 'fix':
                    bad = q['wrong']
                    wrong_word = w.replace(ch, bad, 1)
                    if bad not in pool or bad == ch:
                        rq['problem'] = f'錯字「{bad}」不是這一組的其他字'
                    elif D.has(wrong_word):
                        rq['problem'] = f'錯的寫法「{wrong_word}」在辭典裡也是一個詞'
                    rq['wrong_word'] = wrong_word
                if not rq['problem'] and len(w) > 1 and not D.has(w) and t != 'idiom':
                    issue(u, '練習題（提醒）', ch, f'第 {i} 題的「{w}」辭典沒收，請確認是常見說法')
                for k in ('text', 'hint', 'word', 'wrong'):
                    if q.get(k):
                        item[k] = q[k]
                item['answer'] = ch
                if t == 'fix':
                    item['shown'] = q['text'].replace(w, rq.get('wrong_word', w), 1)
            elif t == 'odd':
                per = []
                for ww, c in q['items']:
                    if c not in ww:
                        rq['problem'] = f'「{ww}」裡沒有「{c}」'
                    syl, full, how = word_zhuyin(D, ww, c, aliases=al)
                    per.append({'word': ww, 'char': c, 'zhuyin': syl})
                    if syl is None and not rq['problem']:
                        rq['problem'] = f'「{ww}」推不出「{c}」的讀音（{how}）'
                cnt = {}
                for p in per:
                    cnt[p['char']] = cnt.get(p['char'], 0) + 1
                lone = [p for p in per if cnt[p['char']] == 1]
                if not rq['problem'] and not (len(cnt) == 2 and len(lone) == 1):
                    rq['problem'] = '不是剛好一個詞用的字不同'
                rq['per'] = per
                item['items'] = per
                item['answer'] = lone[0]['word'] if len(lone) == 1 else None
            elif t == 'build':
                rad = D.radical.get(ch)
                if ch not in pool:
                    rq['problem'] = f'「{ch}」不是這一組的字'
                elif rad and rad not in q['parts'] and not (rad == '辵' and '辶' in q['parts']):
                    rq['problem'] = f'部件 {"＋".join(q["parts"])} 裡沒有辭典部首「{rad}」'
                item['parts'] = q['parts']
                item['answer'] = ch
            else:
                rq['problem'] = f'不認得的題型 {t}'
            if rq['problem']:
                issue(u, '練習題', ch or '', f'第 {i} 題：{rq["problem"]}')
            else:
                app_unit['practice'].append(item)
            ru['practice'].append(rq)
        app['units'].append(app_unit)
        review.append(ru)
    return app, review, issues


STATUS = {'ok': '', 'phrase': '（短語，辭典未收）', 'neutral': ' ✓ 輕聲', 'conflict': ' ✗ 讀音不同', 'missing': ' ？ 辭典無此詞'}
TYPES = {'fill': '填入正確的字', 'idiom': '詞語填字', 'fix': '改錯字', 'odd': '哪個字不同', 'build': '部件組字'}


def blank(text, word, ch):
    i = text.find(word)
    j = i + word.index(ch)
    return text[:j] + f'（**{ch}**）' + text[j + 1:]


def write_md(review, issues):
    L = ['# 形近字資料核對表', '',
         '由 `tools/build-lookalikes.py` 產生，請勿手改；要修改請改 `data/lookalikes/units/` 再重新產生。',
         '注音全部來自教育部《重編國語辭典修訂本》。「書上」只用來比對，不會顯示在 App。', '']
    kinds = OrderedDict()
    for it in issues:
        kinds.setdefault(it['kind'], []).append(it)
    L += ['## 需要確認的地方', '']
    if not issues:
        L += ['沒有。', '']
    for k, its in kinds.items():
        L += [f'### {k}（{len(its)}）', '']
        L += [f'- 第 {it["unit"]} 單元「{it["char"]}」：{it["text"]}' for it in its]
        L += ['']
    fixed = [(ru['unit'], x) for ru in review for x in ru['skipped'] if '以辭典為主' in x['reason']]
    if fixed:
        L += [f'## 已照辭典改正（{len(fixed)}）', '', '書上和辭典不一樣的地方，一律以辭典為主。', '']
        L += [f'- 第 {n} 單元「{x["char"]}」{x["what"]}：{x["reason"]}' for n, x in fixed]
        L += ['']
    for ru in review:
        L += [f'## 第 {ru["unit"]} 單元（書頁 {ru["page"]}）：{"、".join(c["char"] for c in ru["chars"])}', '']
        if ru['tip']:
            L += [f'> 分辨方法：{ru["tip"]}', '']
        for rc in ru['chars']:
            rad = rc['dict_radical'] or rc['radical']
            L += [f'### {rc["char"]}（{rad}部）', '']
            for rg in rc['groups']:
                shown = rg['shown'] or '（不顯示）'
                head = f'**{shown}**' if rg['shown'] == rg['book'] else f'**{shown}**（書上 {rg["book"]}）'
                L += [f'- {head}']
                for n, s in enumerate(rg['senses'], 1):
                    note = f'（{s["note"]}）' if s.get('note') else ''
                    ws = '、'.join(w['w'] + (f' {w["zhuyin"]}' if w['zhuyin'] else '') + STATUS[w['status']]
                                  for w in s['words'])
                    L += [f'  {n}. {s["gloss"]}{note}' + (f'　例：{ws}' if ws else '')]
                if rg['dict_defs']:
                    L += ['  - 辭典釋義：' + ' ／ '.join(rg['dict_defs'][:4])]
            L += ['']
        if ru['related']:
            L += ['**補充形近字**：' + '、'.join(
                f'{r["char"]} {r["zhuyin"] or "?"}（{r["word"]}）' for r in ru['related']), '']
        if ru['skipped']:
            L += ['**沒收進來或照辭典改過的**', '']
            L += [f'- 「{s["char"]}」{s.get("book", "")} {s["what"]}：{s["reason"]}' for s in ru['skipped']]
            L += ['']
        L += ['**練習題**', '', '| # | 題型 | 題目 | 答案 |', '|---|---|---|---|']
        for q in ru['practice']:
            t = q['type']
            if t == 'fill':
                body, ans = blank(q['text'], q['word'], q['char']), q['char']
            elif t == 'idiom':
                body, ans = f'{q["word"].replace(q["char"], "（　）", 1)}：{q["hint"]}', q['char']
            elif t == 'fix':
                body = q['text'].replace(q['word'], q.get('wrong_word', q['word']), 1)
                ans = f'{q["wrong"]} → {q["char"]}'
            elif t == 'odd':
                body = '、'.join(f'{p["word"]}（{p["zhuyin"] or "?"}）' for p in q.get('per', []))
                cnt = {}
                for p in q.get('per', []):
                    cnt[p['char']] = cnt.get(p['char'], 0) + 1
                ans = '、'.join(f'{p["word"]}（{p["char"]}）' for p in q.get('per', []) if cnt[p['char']] == 1)
            elif t == 'build':
                body, ans = '＋'.join(q['parts']), q['char']
            else:
                body, ans = '', ''
            if q['problem']:
                ans += f' ⚠ {q["problem"]}'
            L += [f'| {q["n"]} | {TYPES.get(t, t)} | {body} | {ans} |']
        L += ['']
    os.makedirs(os.path.dirname(OUT_MD), exist_ok=True)
    open(OUT_MD, 'w', encoding='utf-8').write('\n'.join(L))


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    D = Dict(sys.argv[1])
    app, review, issues = build(D, load_units())
    with open(OUT_JSON, 'w', encoding='utf-8') as f:
        json.dump(app, f, ensure_ascii=False, separators=(',', ':'))
    write_md(review, issues)
    print(f'{len(app["units"])} 組、{len(app["chars"])} 個字、{sum(len(u["practice"]) for u in app["units"])} 題練習；需要確認 {len(issues)} 處')
    for it in issues:
        print(f'  {it["unit"]:>3} {it["kind"]} {it["char"]}：{it["text"]}')


if __name__ == '__main__':
    main()
