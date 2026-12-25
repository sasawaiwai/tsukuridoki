// 目的別検索の自動試験（リポジトリの中のファイルだけで確かめる分）。収録データの正本を使う試験は、非公開側にある
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { PUBLIC_STATES, regressions } from '../scripts/build-search.mjs';
import { publicErrors } from '../scripts/public-shape.mjs';
import { jstToday } from '../src/lib/purpose-match.mjs';
import { conditionText, lookUp, specText, type Condition } from '../src/lib/purpose-search.ts';
import { todayJST } from '../src/lib/period.ts';

const read = (name: string) => JSON.parse(readFileSync(`data/search/${name}`, 'utf8'));
const pub = read('public.json');
const gate = read('gate.json');
const purposes = read('purposes.json');
const data = { ...pub, printers: gate.printers, stale_days: gate.stale_days };

test('公開データが、公開してよい項目だけでできている', () => assert.deepEqual(publicErrors(pub), []));
test('収録データの正本が、リポジトリに入っていない', () => {
  assert.ok(!existsSync('data/search/source.json'));
  assert.deepEqual(readdirSync('data/search').filter((f) => !['public.json', 'gate.json', 'purposes.json', ...(pub.sample ? ['sample.json'] : [])].includes(f)), []);
});
test('台帳の承認には、承認した人と日付がある（なければ null）', () => {
  for (const p of purposes.pages) if (p.approved !== null) assert.ok(p.approved.by && /^\d{4}-\d{2}-\d{2}$/.test(p.approved.at), p.slug);
});
test('公開判定の社数が、公開データから数えた結果と同じ', () => {
  for (const p of gate.pages) {
    const out = lookUp(data, purposes.pages.find((x: any) => x.slug === p.slug).conditions, gate.checked_on);
    assert.deepEqual([out.sure, out.conditional, out.unknown.length], [p.counts.match, p.counts.conditional, p.counts.unknown], p.slug);
  }
});
test('公開するページは、社数・承認を満たし、検索エンジンに出すページは調査率も満たしている', () => {
  for (const p of gate.pages.filter((x: any) => PUBLIC_STATES.includes(x.state))) {
    assert.ok(p.counts.all >= purposes.gate.min_printers && p.problems.length === 0);
  }
  assert.ok(gate.pages.every((p: any) => !p.sitemap || (p.state === 'indexed_public' && !pub.sample)));
  for (const p of gate.pages.filter((x: any) => x.state === 'indexed_public')) for (const s of p.surveys) assert.ok(s.done >= Math.ceil((s.target * purposes.gate.index_researched_percent) / 100));
});
test('公開中のページの消失・急な減少を見つける', () => {
  const page = (slug: string, all: number) => ({ slug, state: 'preview_public', counts: { all }, problems: [], waiting: [] });
  assert.equal(regressions([page('a', 10)], [page('a', 7)]).length, 0);
  assert.equal(regressions([page('a', 10)], [page('a', 6)]).length, 1);
  assert.equal(regressions([page('a', 10)], []).length, 1);
});
test('「今日」の決め方が、サイトのほかのページと同じ', () => {
  for (const t of ['2026-12-25T14:59:59Z', '2026-12-25T15:00:00Z', '2026-12-31T15:00:00Z']) assert.equal(jstToday(new Date(t)), todayJST(new Date(t)));
});
test('条件と値の文', () => {
  assert.equal(conditionText({ type: 'pages_at_least', n: 500 } as Condition), '本文500ページ以上');
  const base = { status: 'confirmed', conditions: [], evidence: [], valid_from: null, valid_until: null };
  assert.equal(specText({ ...base, attribute: 'copies', basis: 'regular', value: { kind: 'range', min: 30, max: null, max_state: 'not_stated', multiple_of: null } }), '30冊から（上限の記載なし）');
  assert.equal(specText({ ...base, attribute: 'copies', basis: 'unknown', value: { kind: 'range', min: 1, max: 10, max_state: 'stated', multiple_of: null } }), '1〜10冊（通常の注文か見本かの記載なし）');
});
