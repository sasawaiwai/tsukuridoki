import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Fair } from '../src/lib/types.ts';
import { pickTickets, ticketStub } from '../src/lib/tickets.ts';

// トップのチケット（仕様書64-4）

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

const ids = (fairs: Fair[]) => fairs.map((f) => f.fair_id);

test('開催中：終了日の近い2件＋残りから掲載日の新しい2件。表示は終了間近→新着の順', () => {
  const fairs = [
    fair('end-1210', { end_date: '2026-12-10', published_at: '2026-09-01' }),
    fair('end-1207', { end_date: '2026-12-07', published_at: '2026-09-02' }),
    fair('end-1231', { end_date: '2026-12-31', published_at: '2026-12-03' }),
    fair('new-1204', { end_date: '2027-01-31', published_at: '2026-12-04' }),
    fair('old', { end_date: '2027-03-31', published_at: '2026-08-01' }),
  ];
  assert.deepEqual(ids(pickTickets('now', fairs, today)), ['end-1207', 'end-1210', 'new-1204', 'end-1231']);
});

test('開催中：カード間で重複しない（終了間近にも新着にも当たるフェアは1回だけ）', () => {
  const fairs = [
    fair('both', { end_date: '2026-12-06', published_at: '2026-12-04' }),
    fair('end2', { end_date: '2026-12-08', published_at: '2026-09-01' }),
    fair('new2', { end_date: '2027-02-01', published_at: '2026-12-01' }),
    fair('new3', { end_date: '2027-02-01', published_at: '2026-11-20' }),
  ];
  const picked = ids(pickTickets('now', fairs, today));
  assert.equal(new Set(picked).size, picked.length);
  assert.deepEqual(picked, ['both', 'end2', 'new2', 'new3']);
});

test('開催中：終了日未定・通年常設・定期開催は終了間近の枠に入らない（新着の枠には入りうる）', () => {
  const fairs = [
    fair('undated', { published_at: '2026-09-01' }), // 終了日なし
    fair('ongoing', { timing_type: 'ongoing', start_date: undefined, published_at: '2026-12-04' }),
    fair('recurring', { timing_type: 'recurring', start_date: undefined, published_at: '2026-08-01' }),
    fair('dated', { end_date: '2027-05-01', published_at: '2026-07-01' }),
  ];
  const picked = pickTickets('now', fairs, today);
  // 終了間近の枠は dated だけ。残り3枠を新しい順で補う
  assert.deepEqual(ids(picked), ['dated', 'ongoing', 'undated', 'recurring']);
});

test('開催中：開催前・終了済みは入れない', () => {
  const fairs = [
    fair('upcoming', { start_date: '2026-12-20', end_date: '2026-12-25' }),
    fair('expired', { start_date: '2026-11-01', end_date: '2026-12-01' }),
    fair('active', { end_date: '2026-12-31' }),
  ];
  assert.deepEqual(ids(pickTickets('now', fairs, today)), ['active']);
});

test('開催中：足りないときは他方の枠で補い、全体が4件未満なら実数', () => {
  // 終了日のあるフェアが1件だけ → 新着の枠で3件
  const fairs = [
    fair('end', { end_date: '2026-12-09' }),
    fair('u1', { published_at: '2026-12-01' }),
    fair('u2', { published_at: '2026-11-01' }),
    fair('u3', { published_at: '2026-10-01' }),
    fair('u4', { published_at: '2026-09-01' }),
  ];
  assert.deepEqual(ids(pickTickets('now', fairs, today)), ['end', 'u1', 'u2', 'u3']);
  // 全体が3件
  assert.equal(pickTickets('now', fairs.slice(0, 3), today).length, 3);
  assert.deepEqual(pickTickets('now', [], today), []);
});

test('開催中：同じ終了日・同じ掲載日はIDの順で安定する', () => {
  const fairs = [
    fair('b', { end_date: '2026-12-10', published_at: '2026-10-01' }),
    fair('a', { end_date: '2026-12-10', published_at: '2026-10-01' }),
    fair('d', { end_date: '2027-01-10', published_at: '2026-10-01' }),
    fair('c', { end_date: '2027-01-10', published_at: '2026-10-01' }),
  ];
  assert.deepEqual(ids(pickTickets('now', fairs, today)), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(pickTickets('now', [...fairs].reverse(), today)), ['a', 'b', 'c', 'd']);
});

test('新着：掲載日の新しい順に最大4件。ほかのタブは出さない', () => {
  const fairs = ['2026-12-01', '2026-12-04', '2026-11-20', '2026-12-03', '2026-11-30'].map((d, i) => fair(`n${i}`, { published_at: d }));
  assert.deepEqual(ids(pickTickets('new', fairs, today)), ['n1', 'n3', 'n0', 'n4']);
  for (const view of ['this-month', 'next-month', 'this-year', 'ongoing']) {
    assert.deepEqual(pickTickets(view, fairs, today), [], view);
  }
});

test('半券の表示：終了日・未定・常設・定期・開始日・次の入稿日', () => {
  assert.deepEqual(ticketStub(fair('a', { end_date: '2026-12-08' }), today), { label: '終了日', value: '12/8' });
  assert.deepEqual(ticketStub(fair('b', {}), today), { label: '終了日', value: '未定' });
  assert.deepEqual(ticketStub(fair('c', { timing_type: 'ongoing' }), today), { label: '期間', value: '常設' });
  assert.deepEqual(ticketStub(fair('d', { timing_type: 'recurring' }), today), { label: '期間', value: '定期' });
  assert.deepEqual(ticketStub(fair('e', { start_date: '2026-12-20', end_date: '2026-12-31' }), today), { label: '開始日', value: '12/20' });
  const dates = fair('f', { timing_type: 'specific_dates', start_date: undefined, submission_dates: [{ date: '2026-12-05' }, { date: '2026-12-19' }] } as Partial<Fair>);
  assert.deepEqual(ticketStub(dates, today), { label: '次の入稿日', value: '12/5' });
});
