import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Fair } from '../src/lib/types.ts';
import { categoryEntries, categoryPageKeys } from '../src/lib/category-pages.ts';
import { categorySearchQuery, FAIR_CATEGORIES, OTHER_CATEGORY, processCategoryKey } from '../src/lib/categories.ts';

// 加工・特典から探す（仕様書64-5）

const today = '2026-12-05';
function fair(fair_id: string, overrides: Partial<Fair>): Fair {
  return {
    fair_id,
    slug: fair_id,
    fair_name: fair_id,
    printer_id: 'test-printer',
    category: 'dojinshi',
    sources: ['https://example.com/'],
    summary: 'テスト',
    source_type: 'official_fair',
    verification_status: 'verified',
    published_at: '2026-10-01',
    start_date: '2026-11-01',
    ...overrides,
  };
}

test('入口：16種すべてを定義の順に出す。件数は開催中・開催前だけ、0件でも出す', () => {
  const fairs = [
    fair('open-foil', { processes: ['foil'], end_date: '2026-12-31' }),
    fair('past-foil', { processes: ['foil'], end_date: '2026-11-30' }),
    fair('past-pp', { processes: ['pp'], end_date: '2026-11-30' }),
  ];
  const entries = categoryEntries(fairs, today);
  assert.equal(entries.length, 16);
  assert.deepEqual(entries.map((e) => e.category.key), [...FAIR_CATEGORIES, OTHER_CATEGORY].map((c) => c.key));
  const byKey = new Map(entries.map((e) => [e.category.key, e]));
  assert.deepEqual([byKey.get('foil')!.openCount, byKey.get('foil')!.hasPage], [1, true]);
  // 終了済みだけ：件数0（リンクにしない）だが、ページはある（属性別ページと同じ決まり）
  assert.deepEqual([byKey.get('pp')!.openCount, byKey.get('pp')!.hasPage], [0, true]);
  assert.deepEqual([byKey.get('endpaper')!.openCount, byKey.get('endpaper')!.hasPage], [0, false]);
});

test('カテゴリ別ページは、終了済みを含めて1件以上あるカテゴリだけ作る', () => {
  const fairs = [fair('a', { processes: ['foil'] }), fair('b', { benefit_types: ['discount'], end_date: '2026-01-31' }), fair('c', {})];
  assert.deepEqual(categoryPageKeys(fairs).map((c) => c.key), ['foil', 'discount', 'other']);
});

test('検索ページへのリンクの条件：加工・特典の値をそのまま渡す。その他は条件なし', () => {
  const q = (key: string) => categorySearchQuery([...FAIR_CATEGORIES, OTHER_CATEGORY].find((c) => c.key === key)!);
  assert.equal(q('foil'), '?process=foil,blind_emboss,emboss,deboss');
  assert.equal(q('die-cut-other'), '?process=die_cut,perforation,hole_punch');
  assert.equal(q('limited'), '?benefit=limited_product,limited_set');
  assert.equal(q('other'), '');
});

test('加工チップの色：加工が属するカテゴリ', () => {
  assert.equal(processCategoryKey('matte_pp'), 'pp');
  assert.equal(processCategoryKey('hole_punch'), 'die-cut-other');
  assert.equal(processCategoryKey('edge_printing'), 'book-edge');
  assert.equal(processCategoryKey('unknown_process'), 'other');
});
