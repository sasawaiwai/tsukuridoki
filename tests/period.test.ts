import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Fair } from '../src/lib/types.ts';
import {
  addMonths,
  cardLabel,
  effectiveFrom,
  effectiveUntil,
  deadlineDate,
  endingLabel,
  getStatus,
  inView,
  isEndingSoon,
  isNew,
  isUpdated,
  deadlineTimePassed,
  nowTimeJST,
  todayJST,
  viewDate,
  type ViewKey,
} from '../src/lib/period.ts';
import { markDeadlinePassed } from '../src/lib/data.ts';
import { pickTickets } from '../src/lib/tickets.ts';

function fair(overrides: Partial<Fair>): Fair {
  return {
    fair_id: 'test-fair',
    slug: 'test-fair',
    fair_name: 'テストフェア',
    printer_id: 'test-printer',
    category: 'dojinshi',
    sources: ['https://example.com/'],
    summary: 'テスト',
    source_type: 'official_fair',
    verification_status: 'verified',
    published_at: '2026-01-01',
    ...overrides,
  };
}

const TODAY = '2026-10-04'; // 日曜日

test('todayJST：UTCの夜は日本時間では翌日になる', () => {
  assert.equal(todayJST(new Date('2026-10-04T15:30:00Z')), '2026-10-05');
  assert.equal(todayJST(new Date('2026-10-04T14:59:59Z')), '2026-10-04');
});

test('addMonths：月末の丸めとうるう年', () => {
  assert.equal(addMonths('2026-08-31', 6), '2027-02-28');
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-10-04', 3), '2027-01-04');
});

test('F・U：usable_* が優先され、null なら start/end で代用', () => {
  const f = fair({ start_date: '2026-10-01', end_date: '2026-11-30', usable_until: '2026-11-25' });
  assert.equal(effectiveFrom(f), '2026-10-01');
  assert.equal(effectiveUntil(f), '2026-11-25');
  const g = fair({ start_date: '2026-10-01', usable_from: '2026-10-05' });
  assert.equal(effectiveFrom(g), '2026-10-05');
  assert.equal(effectiveUntil(g), null);
});

test('状態：開始前・開始当日・終了当日・終了翌日・不明', () => {
  const f = fair({ start_date: '2026-10-04', end_date: '2026-10-10' });
  assert.equal(getStatus(f, '2026-10-03'), 'upcoming');
  assert.equal(getStatus(f, '2026-10-04'), 'active');
  assert.equal(getStatus(f, '2026-10-10'), 'active');
  assert.equal(getStatus(f, '2026-10-11'), 'expired');
  assert.equal(getStatus(fair({}), TODAY), 'active'); // F・U とも null → 開催中（終了日の記載なし）
  assert.equal(getStatus(fair({ end_date: '2026-10-10' }), TODAY), 'active'); // F が null → 開始済み
  assert.equal(getStatus(fair({ start_date: '2026-09-01' }), TODAY), 'active'); // U が null → 終了日不明
});

const VIEWS: ViewKey[] = ['new', 'now', 'this-month', 'next-month', 'this-year', 'ongoing'];
/**
 * 6つの見方のうち、出るものだけを返す。
 * テスト用のフェアは掲載日が 2026-01-01（30日より前）なので「新着」には出ない。新着は下の専用のテストで確かめる
 */
const shownIn = (f: Fair, today: string) => VIEWS.filter((v) => inView(f, v, today));

test('6つの見方：timing-design 3-2 の例（今日＝10月6日）', () => {
  const today = '2026-10-06';
  const seeThrough = fair({ start_date: '2026-05-16', end_date: '2026-10-16' });
  const wabon = fair({ start_date: '2026-10-01', end_date: '2027-02-26' });
  const anniversary = fair({ timing_type: 'specific_dates', submission_dates: [{ date: '2026-10-15' }, { date: '2026-11-19' }] });
  const reprint = fair({ timing_type: 'ongoing' });
  assert.deepEqual(shownIn(seeThrough, today), ['now', 'this-month', 'this-year']);
  assert.deepEqual(shownIn(wabon, today), ['now', 'this-month', 'next-month', 'this-year']);
  assert.deepEqual(shownIn(anniversary, today), ['this-month', 'next-month', 'this-year']);
  // 通年・常設：新着以外のすべて（仕様書57章。並び順は lists で後ろに回す）
  assert.deepEqual(shownIn(reprint, today), ['now', 'this-month', 'next-month', 'this-year', 'ongoing']);
  // 定期開催も同じ
  assert.deepEqual(shownIn(fair({ timing_type: 'recurring' }), today), ['now', 'this-month', 'next-month', 'this-year', 'ongoing']);
  // 入稿日当日は「今開催中」にも出る。入稿日と入稿日の間は「今開催中」から消える
  assert.ok(inView(anniversary, 'now', '2026-10-15'));
  assert.ok(!inView(anniversary, 'now', '2026-10-16'));
  assert.ok(!inView(anniversary, 'this-month', '2026-10-16')); // 10月にはもう入稿日がない
});

test('新着：掲載日を1日目として30日目まで（NEWラベルの7日とは別。仕様書36章）', () => {
  const f = fair({ start_date: '2026-10-01', end_date: '2026-12-31', published_at: '2026-10-01' });
  assert.ok(inView(f, 'new', '2026-10-01')); // 1日目
  assert.ok(inView(f, 'new', '2026-10-30')); // 30日目
  assert.ok(!inView(f, 'new', '2026-10-31')); // 31日目
  // NEWラベルは7日目まで（新着に入っていても、8日目からはNEWを付けない）
  assert.equal(isNew(f, '2026-10-07'), true);
  assert.equal(isNew(f, '2026-10-08'), false);
  assert.ok(inView(f, 'new', '2026-10-08'));
  // 新着から外れても、ほかの見方には今までどおり出る
  assert.deepEqual(shownIn(f, '2026-10-31'), ['now', 'this-month', 'next-month', 'this-year']);
  // 掲載日が先の日付（予約投稿の扱いはない）・終了済み・通年常設・定期開催は出さない
  assert.ok(!inView(f, 'new', '2026-09-30'));
  assert.ok(!inView(fair({ end_date: '2026-10-05', published_at: '2026-10-01' }), 'new', '2026-10-06'));
  assert.ok(!inView(fair({ timing_type: 'ongoing', published_at: '2026-10-01' }), 'new', '2026-10-02'));
  assert.ok(!inView(fair({ timing_type: 'recurring', published_at: '2026-10-01' }), 'new', '2026-10-02'));
});

test('今月・年内は「これから」だけを見る（月のはじめに終わったものは出さない）', () => {
  const endedEarly = fair({ start_date: '2026-09-01', end_date: '2026-10-03' });
  assert.deepEqual(shownIn(endedEarly, '2026-10-06'), []);
  const endsToday = fair({ start_date: '2026-09-01', end_date: '2026-10-06' });
  assert.deepEqual(shownIn(endsToday, '2026-10-06'), ['now', 'this-month', 'this-year']);
});

test('来月：来月1日〜末日と重なれば出る。開始前でも来月に始まれば出る', () => {
  const today = '2026-10-06';
  assert.ok(inView(fair({ start_date: '2026-11-30', end_date: '2026-12-31' }), 'next-month', today)); // 来月末から
  assert.ok(!inView(fair({ start_date: '2026-12-01', end_date: '2026-12-31' }), 'next-month', today)); // 再来月から
  assert.ok(inView(fair({ start_date: '2026-10-01', end_date: '2026-11-01' }), 'next-month', today)); // 来月1日まで
  assert.ok(!inView(fair({ start_date: '2026-10-01', end_date: '2026-10-31' }), 'next-month', today));
  // 12月に見た「来月」は翌年1月
  assert.ok(inView(fair({ start_date: '2027-01-10', end_date: '2027-01-20' }), 'next-month', '2026-12-15'));
});

test('終了日不明（なくなり次第終了）：今開催中・今月・年内には出し、来月には出さない', () => {
  const today = '2026-10-06';
  assert.deepEqual(shownIn(fair({ start_date: '2026-09-01', end_date_text: 'なくなり次第終了' }), today), ['now', 'this-month', 'this-year']);
  // 来月に始まる終了日不明のフェアは、開始日の来月には出る
  assert.deepEqual(shownIn(fair({ start_date: '2026-11-10' }), today), ['next-month', 'this-year']);
  // 開始日も終了日も書かれていない（公式で開催中と確認したもの）も、終了日不明と同じ扱い（仕様書10章）
  assert.deepEqual(shownIn(fair({}), today), ['now', 'this-month', 'this-year']);
});

test('年内：今日から12月31日までの間に少なくとも1日使えるか', () => {
  assert.ok(inView(fair({ start_date: '2026-12-31', end_date: '2027-01-31' }), 'this-year', '2026-10-06'));
  assert.ok(!inView(fair({ start_date: '2027-01-01', end_date: '2027-01-31' }), 'this-year', '2026-10-06'));
});

test('viewDate：その見方で最初に使える日（並び順に使う）', () => {
  const anniversary = fair({ timing_type: 'specific_dates', submission_dates: [{ date: '2026-10-15' }, { date: '2026-11-19' }] });
  assert.equal(viewDate(anniversary, 'this-month', '2026-10-06'), '2026-10-15');
  assert.equal(viewDate(anniversary, 'next-month', '2026-10-06'), '2026-11-19');
  assert.equal(viewDate(fair({ start_date: '2026-10-01', end_date: '2026-12-31' }), 'next-month', '2026-10-06'), '2026-11-01');
  assert.equal(viewDate(anniversary, 'now', '2026-10-06'), null);
});

test('入稿日限定：状態・F・U・期限の日', () => {
  const f = fair({ timing_type: 'specific_dates', submission_dates: [{ date: '2026-10-15' }, { date: '2026-11-19' }] });
  assert.equal(getStatus(f, '2026-10-06'), 'upcoming');
  assert.equal(getStatus(f, '2026-10-15'), 'active');
  assert.equal(getStatus(f, '2026-10-16'), 'upcoming'); // 次の入稿日を待つ
  assert.equal(getStatus(f, '2026-11-20'), 'expired');
  assert.equal(effectiveFrom(f), '2026-10-15');
  assert.equal(effectiveUntil(f), '2026-11-19');
  assert.equal(deadlineDate(f, '2026-10-16'), '2026-11-19');
  assert.equal(endingLabel(f, '2026-10-15'), '本日入稿日');
  assert.equal(endingLabel(f, '2026-10-14'), '明日入稿日');
  assert.equal(endingLabel(f, '2026-10-12'), '入稿日まであと3日');
  assert.equal(endingLabel(f, '2026-10-06'), null); // 9日後
  assert.equal(cardLabel(f, '2026-11-20')?.text, '終了');
});

test('通年・常設・定期開催：常に開催中。期限・終了間近はない', () => {
  for (const timing_type of ['ongoing', 'recurring'] as const) {
    const f = fair({ timing_type });
    assert.equal(getStatus(f, '2026-10-06'), 'active');
    assert.equal(deadlineDate(f, '2026-10-06'), null);
    assert.equal(cardLabel(f, '2026-10-06'), null);
  }
  const f = fair({ timing_type: 'ongoing' });
  assert.equal(getStatus(f, '2026-10-06'), 'active');
  assert.equal(effectiveUntil(f), null);
  assert.equal(deadlineDate(f, '2026-10-06'), null);
  assert.equal(isEndingSoon(f, '2026-10-06'), false);
  assert.equal(cardLabel(f, '2026-10-06'), null);
});

test('終了間近：ラベルと境界', () => {
  const end = (end_date: string) => fair({ start_date: '2026-09-01', end_date });
  assert.equal(endingLabel(end('2026-10-04'), TODAY), '本日終了');
  assert.equal(endingLabel(end('2026-10-05'), TODAY), '明日終了');
  assert.equal(endingLabel(end('2026-10-07'), TODAY), 'あと3日');
  assert.equal(endingLabel(end('2026-10-11'), TODAY), 'あと7日');
  assert.equal(isEndingSoon(end('2026-10-12'), TODAY), false);
  assert.equal(isEndingSoon(end('2026-10-03'), TODAY), false);
  assert.equal(endingLabel(fair({ start_date: '2026-09-01' }), TODAY), null);
});

test('NEW・UPDATE：1日目から7日目まで', () => {
  const f = fair({ published_at: '2026-10-01', updated_at: '2026-10-01' });
  assert.equal(isNew(f, '2026-10-01'), true); // 1日目
  assert.equal(isNew(f, '2026-10-07'), true); // 7日目
  assert.equal(isNew(f, '2026-10-08'), false); // 8日目
  assert.equal(isUpdated(f, '2026-10-07'), true);
  assert.equal(isUpdated(f, '2026-10-08'), false);
  assert.equal(isUpdated(fair({}), TODAY), false); // 更新なし
});

test('カードの状態ラベル：1個だけ・優先順位どおり', () => {
  const label = (overrides: Partial<Fair>) => cardLabel(fair({ start_date: '2026-09-01', ...overrides }), TODAY)?.text ?? null;
  const fresh = { published_at: '2026-10-03', updated_at: '2026-10-03' }; // NEWかつUPDATE
  assert.equal(label({ ...fresh, end_date: '2026-10-04' }), '本日終了');
  assert.equal(label({ ...fresh, end_date: '2026-10-05' }), '明日終了');
  assert.equal(label({ ...fresh, end_date: '2026-10-07' }), 'あと3日');
  assert.equal(label({ ...fresh, end_date: '2026-10-08' }), 'UPDATE'); // あと4日よりUPDATE
  assert.equal(label({ published_at: '2026-10-03', end_date: '2026-10-08' }), 'NEW'); // あと4日よりNEW
  assert.equal(label({ published_at: '2026-09-01', end_date: '2026-10-11' }), 'あと7日');
  assert.equal(label({ published_at: '2026-09-01', end_date: '2026-10-12' }), null);
  assert.equal(label({ published_at: '2026-09-01' }), null); // なくなり次第終了
  assert.equal(label({ end_date: '2026-10-03' }), '終了');
});

// ---- 締切の時刻（仕様書66章） ----

test('nowTimeJST：日本時間の時刻（HH:MM、24時間制）', () => {
  assert.equal(nowTimeJST(new Date('2026-12-09T00:59:00Z')), '09:59');
  assert.equal(nowTimeJST(new Date('2026-12-09T01:00:00Z')), '10:00');
  assert.equal(nowTimeJST(new Date('2026-12-09T15:00:00Z')), '00:00'); // 日本時間では翌日の0時
});

test('締切の時刻：直前・同時刻・直後・翌日', () => {
  const f = fair({ usable_until: '2026-12-09', deadline_time: '10:00' });
  assert.equal(deadlineTimePassed(f, '2026-12-09', '09:59'), false); // 直前
  assert.equal(deadlineTimePassed(f, '2026-12-09', '10:00'), true); // 同時刻で終了
  assert.equal(deadlineTimePassed(f, '2026-12-09', '10:01'), true); // 直後
  assert.equal(deadlineTimePassed(f, '2026-12-08', '23:59'), false); // 前日
  assert.equal(deadlineTimePassed(f, '2026-12-10', '00:00'), true); // 翌日
});

test('締切の時刻：書かれていない・期間限定でないものは補わない', () => {
  assert.equal(deadlineTimePassed(fair({ usable_until: '2026-12-09' }), '2026-12-09', '23:59'), false); // 時刻なし
  assert.equal(deadlineTimePassed(fair({ timing_type: 'ongoing', deadline_time: '10:00' }), '2026-12-09', '23:59'), false); // 常設
  assert.equal(deadlineTimePassed(fair({ deadline_time: '10:00' }), '2026-12-09', '23:59'), false); // 終了日なし
  assert.equal(deadlineTimePassed(fair({ end_date: '2026-12-09', deadline_time: '10:00' }), '2026-12-09', '10:00'), true); // end_date でも判定
});

test('締切の時刻：日付またぎ（0時締切は、その日になった時点で終了）', () => {
  const f = fair({ usable_until: '2026-12-10', deadline_time: '00:00' });
  assert.equal(deadlineTimePassed(f, '2026-12-09', '23:59'), false);
  assert.equal(deadlineTimePassed(f, '2026-12-10', '00:00'), true);
});

test('ビルドの時刻で印を付ける：12/9 10:00締切（日本時間の 9:59・10:00・10:01）', () => {
  const f = fair({ start_date: '2026-11-04', usable_until: '2026-12-09', deadline_time: '10:00' });
  const at = (iso: string) => markDeadlinePassed([f], new Date(iso))[0];
  assert.equal(at('2026-12-09T00:59:00Z').deadline_passed, undefined);
  assert.equal(at('2026-12-09T01:00:00Z').deadline_passed, true);
  assert.equal(at('2026-12-09T01:01:00Z').deadline_passed, true);
  assert.equal(markDeadlinePassed([f], new Date('2026-12-09T01:00:00Z'))[0] === f, false); // 元のデータは書き換えない
  assert.equal(f.deadline_passed, undefined);
});

test('締切の時刻を過ぎたら、当日でも開催中・終了間近・チケットから外れ「終了」になる', () => {
  const day = '2026-12-09';
  const before = fair({ fair_id: 'before', start_date: '2026-11-04', usable_until: day, deadline_time: '10:00' });
  const after = { ...before, fair_id: 'after', deadline_passed: true };

  // 直前：本日終了として開催中に残る
  assert.equal(getStatus(before, day), 'active');
  assert.equal(inView(before, 'now', day), true);
  assert.equal(isEndingSoon(before, day), true);
  assert.equal(cardLabel(before, day)?.text, '本日終了');

  // 過ぎた後：終了
  assert.equal(getStatus(after, day), 'expired');
  for (const view of ['now', 'this-month', 'this-year', 'new'] as ViewKey[]) assert.equal(inView(after, view, day), false, view);
  assert.equal(isEndingSoon(after, day), false);
  assert.equal(endingLabel(after, day), null);
  assert.equal(cardLabel(after, day)?.text, '終了');
  assert.deepEqual(pickTickets('now', [before, after], day).map((f) => f.fair_id), ['before']);
});
