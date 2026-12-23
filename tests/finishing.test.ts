import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildIndex,
  displayGroup,
  matchSelection,
  normalizeName,
  parseFinishingQuery,
  partOptions,
  relatedProcesses,
  searchPrinters,
  termTree,
  toFinishingQueryString,
  type FinishingData,
  type FinishingQuery,
} from '../src/lib/finishing.ts';

// ---- 架空のデータ（試験用。実在の印刷所・対応情報ではない） ----

const fixture: FinishingData = {
  as_of: '2026-01-01',
  version: 'test',
  notice: 'テスト',
  groups: [
    { id: 'g1', name: '分類1' },
    { id: 'print_color', name: '色' },
  ],
  parts: [
    { id: 'cover', name: '表紙' },
    { id: 'body', name: '本文' },
  ],
  terms: [
    { id: 'top', name: '親', group: 'g1', includes: ['mid'], process: 'p_top' },
    { id: 'mid', name: '中', group: 'g1', broader: 'top', includes: ['leaf'], process: 'p_mid' },
    { id: 'leaf', name: '子', group: 'g1', broader: 'mid' },
    { id: 'other', name: '別', group: 'g1', process: 'p_other' },
    { id: 'spot_color_printing', name: '特色', group: 'g1' },
  ],
  printers: [
    { id: 'a', url: 'https://a.example/' },
    { id: 'b', url: 'https://b.example/' },
    { id: 'c', url: 'https://c.example/' },
    { id: 'd', url: 'https://d.example/' },
  ],
  offers: [
    { printer: 'a', term: 'top', status: 'conditional', parts: { cover: 'conditional' } },
    { printer: 'a', term: 'mid', status: 'confirmed', parts: { body: 'confirmed' } },
    { printer: 'a', term: 'other', status: 'confirmed', parts: {} },
    { printer: 'b', term: 'mid', status: 'confirmed', parts: { cover: 'conditional', body: 'confirmed' } },
    { printer: 'c', term: 'leaf', status: 'confirmed', parts: { cover: 'confirmed' } },
    // d は調査済みだが対応データなし
  ],
};
const index = buildIndex(fixture);
const q = (terms: string, mode: 'and' | 'or' = 'and', confirmedOnly = false): FinishingQuery => ({
  selections: terms.split(',').filter(Boolean).map((t) => {
    const [term, part] = t.split(':');
    return part ? { term, part } : { term };
  }),
  mode,
  confirmedOnly,
});
const hit = (query: FinishingQuery) => searchPrinters(index, query).map((r) => r.printer);

test('広い加工を選ぶと、一緒に見る加工だけに対応する印刷所も出る。その先（1段より下）はたどらない', () => {
  assert.deepEqual(hit(q('top')).sort(), ['a', 'b']); // c は子だけ → 出ない
  assert.deepEqual(matchSelection(index, 'b', { term: 'top' })!.hits.map((h) => h.term), ['mid']);
});

test('狭い加工を選んだとき、広い加工だけに対応する印刷所へは広げない', () => {
  assert.deepEqual(hit(q('leaf')), ['c']);
  assert.deepEqual(hit(q('mid')).sort(), ['a', 'b', 'c']);
});

test('状態：選んだ加工そのもののデータを優先し、なければ含めた加工に個別対応ありが1つでもあれば個別対応あり', () => {
  assert.equal(matchSelection(index, 'a', { term: 'top' })!.status, 'conditional');
  assert.equal(matchSelection(index, 'b', { term: 'top' })!.status, 'confirmed');
});

test('部位：指定した部位の状態で判定し、部位が不明なデータは部位を指定した検索に出さない', () => {
  assert.equal(matchSelection(index, 'b', { term: 'mid', part: 'cover' })!.status, 'conditional');
  assert.equal(matchSelection(index, 'a', { term: 'other', part: 'cover' }), null);
  assert.ok(matchSelection(index, 'a', { term: 'other' }));
  assert.deepEqual(partOptions(index, 'top').map((p) => p.id), ['cover', 'body']);
  assert.deepEqual(partOptions(index, 'other'), []);
});

test('すべてに対応（AND）・どれかに対応（OR）', () => {
  assert.deepEqual(hit(q('top,other')), ['a']);
  assert.deepEqual(hit(q('leaf,other')), []); // 0件
  const or = searchPrinters(index, q('top,other,leaf', 'or'));
  assert.deepEqual(or.map((r) => r.printer), ['a', 'b', 'c']); // 当てはまった数の多い順
  assert.deepEqual(or[0].missing, [{ term: 'leaf' }]);
});

test('対応データのない印刷所は、どの検索にも出さない。何も選ばなければ0件', () => {
  assert.ok(!hit(q('top,mid,leaf,other', 'or')).includes('d'));
  assert.deepEqual(hit(q('')), []);
});

test('「個別対応あり」だけに絞る', () => {
  assert.deepEqual(hit(q('top', 'and', true)), ['b']);
  assert.deepEqual(hit(q('top,other', 'and', true)), []);
  assert.deepEqual(hit(q('top,other', 'or', true)).sort(), ['a', 'b']);
});

test('URL：書き出しと読み取りで同じ条件に戻る', () => {
  const query = q('top:cover,other', 'or', true);
  const qs = toFinishingQueryString(query);
  assert.equal(qs, 'finish=top:cover,other&mode=or&confirmed=1');
  assert.deepEqual(parseFinishingQuery(new URLSearchParams(qs), index), { query, dropped: false });
  assert.equal(toFinishingQueryString(q('')), '');
});

test('URL：知らない加工・部位は外して知らせる。重複は1つにする', () => {
  const read = (s: string) => parseFinishingQuery(new URLSearchParams(s), index);
  assert.deepEqual(read('finish=top,nai').query.selections, [{ term: 'top' }]);
  assert.equal(read('finish=top,nai').dropped, true);
  assert.deepEqual(read('finish=top:nai'), { query: q('top'), dropped: true });
  assert.deepEqual(read('finish=top,top&finish=other').query.selections, [{ term: 'top' }, { term: 'other' }]);
  assert.equal(read('finish=%3Cscript%3E,__proto__').query.selections.length, 0);
});

test('関連フェアの加工：選んだ加工と一緒に見る加工のうち、加工マスターにあるものだけ', () => {
  assert.deepEqual([...relatedProcesses(index, [{ term: 'top' }])], ['p_top', 'p_mid']);
  assert.deepEqual([...relatedProcesses(index, [{ term: 'leaf' }])], []);
});

test('加工名の検索：全角半角・大文字小文字・ひらがなカタカナを区別しない', () => {
  assert.equal(normalizeName('ＰＰ かこう'), normalizeName('pp カコウ'));
});

// ---- 本物のデータ（検収済み v1.2） ----

const real = JSON.parse(readFileSync(new URL('../data/finishing/search.json', import.meta.url), 'utf8')) as FinishingData;
const realIndex = buildIndex(real);
const realHit = (terms: string, mode: 'and' | 'or' = 'and') => searchPrinters(realIndex, q(terms, mode)).map((r) => r.printer).sort();

test('実データ：件数と、公開してよい項目だけであること', () => {
  assert.equal(real.terms.length, 260);
  assert.equal(real.offers.length, 695);
  assert.equal(real.printers.length, 33);
  assert.deepEqual(Object.keys(real), ['as_of', 'version', 'notice', 'groups', 'parts', 'terms', 'printers', 'offers']);
  assert.doesNotMatch(JSON.stringify(real), /AIW-|RPT-|sha256|evidence|human_check|not_researched/);
});

test('実データ：特色印刷は13社。部位を指定すると表紙8・表紙内側4・本文7社で、部位不明のツクヨミは出ない', () => {
  const all = ['axis', 'comflex', 'eikou', 'k9', 'kanbi', 'koshin', 'kurieisha', 'luck', 'otaclub', 'printmouse', 'ryokuyou', 'taiyou', 'tsukuyomi'];
  assert.deepEqual(realHit('spot_color_printing'), all);
  assert.equal(realHit('spot_color_printing:cover').length, 8);
  assert.equal(realHit('spot_color_printing:cover_inner').length, 4);
  assert.equal(realHit('spot_color_printing:body').length, 7);
  for (const part of ['cover', 'cover_inner', 'body']) assert.ok(!realHit(`spot_color_printing:${part}`).includes('tsukuyomi'));
});

test('実データ：特色印刷に、多色刷り・特色風・下位語の先（表紙5色印刷など）を混ぜない', () => {
  const hits = new Set(searchPrinters(realIndex, q('spot_color_printing')).flatMap((r) => r.matches.flatMap((m) => m.hits.map((h) => h.term))));
  for (const id of ['cover_multicolor', 'cover_pseudo_spot_single', 'body_2c_cmyk', 'cover_5c', 'color_plus_white']) assert.ok(!hits.has(id), id);
});

test('実データ：疑似小口染めは小口染めに混ざらない', () => {
  assert.deepEqual(realHit('pseudo_edge_color'), ['orangekoubou']);
  assert.ok(!realHit('edge_dyeing').includes('orangekoubou'));
  assert.ok(!searchPrinters(realIndex, q('edge_dyeing')).some((r) => r.matches[0].hits.some((h) => h.term !== 'edge_dyeing')));
});

test('実データ：特色印刷は画面では「色・インキ」に置き、データの分類は変えない', () => {
  const spot = real.terms.find((t) => t.id === 'spot_color_printing')!;
  assert.equal(spot.group, 'body');
  assert.equal(displayGroup(spot), 'print_color');
  const tree = termTree(real);
  assert.ok(tree.find((g) => g.group.id === 'print_color')!.nodes.some((n) => n.term.id === 'spot_color_printing'));
  // すべての加工が、どこかの分類に1回だけ出る
  const shown = tree.flatMap((g) => g.nodes.map((n) => n.term.id));
  assert.equal(shown.length, real.terms.length);
  assert.equal(new Set(shown).size, real.terms.length);
});
