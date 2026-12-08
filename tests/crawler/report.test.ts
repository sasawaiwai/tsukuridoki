// 巡回の状況レポート（crawler/report.ts）。GitHub・外部のサイトにはつながない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Printer } from '../../src/lib/types.ts';
import { buildStatus, lastSlot, nextSlot, renderMarkdown, scheduleEnabled, type ReportInput, type RunInfo } from '../../crawler/report.ts';
import type { StateEntry } from '../../crawler/state.ts';

const HASH_A = `sha256:${'a'.repeat(64)}`;
const HASH_B = `sha256:${'b'.repeat(64)}`;

const printer = (id: string, crawl_policy: Printer['crawl_policy'] = 'allowed'): Printer => ({
  printer_id: id,
  name: id,
  official_url: `https://${id}.example/`,
  domains: [`${id}.example`],
  link_policy: 'deep_link_ok',
  crawl_policy,
});

const entry = (overrides: Partial<StateEntry> = {}): StateEntry => ({
  url: 'https://a.example/fair/',
  printer_id: 'a',
  content_hash: HASH_A,
  reviewed_hash: HASH_A,
  content_chars: 1000,
  etag: null,
  last_modified: null,
  last_fetched_at: '2026-12-08T03:50:00+09:00',
  fetch_status: 'ok',
  http_status: 200,
  last_attempted_at: '2026-12-08T03:50:00+09:00',
  consecutive_failures: 0,
  ...overrides,
});

const run = (created_at: string, overrides: Partial<RunInfo> = {}): RunInfo => ({
  id: '1',
  event: 'schedule',
  status: 'completed',
  conclusion: 'success',
  created_at,
  url: 'https://github.com/example/actions/runs/1',
  ...overrides,
});

const input = (overrides: Partial<ReportInput> = {}): ReportInput => ({
  now: new Date('2026-12-08T09:00:00+09:00'), // 火曜
  scheduleEnabled: true,
  runs: [run('2026-12-07T18:43:00Z')], // 火曜 3:43（日本時間）
  lastMeta: null,
  state: [entry()],
  printers: [printer('a'), printer('m', 'manual_only')],
  ...overrides,
});

const jst = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 16);

// ---- 予定（火曜・金曜 3:43 日本時間） ----

test('予定：火曜→金曜→火曜（3日・4日の間隔）。日本時間で数える', () => {
  const tue = lastSlot(new Date('2026-12-08T09:00:00+09:00'));
  assert.equal(jst(tue), '2026-12-08T03:43');
  assert.equal(tue.toISOString(), '2026-12-07T18:43:00.000Z'); // UTC では月曜
  const fri = nextSlot(tue);
  assert.equal(jst(fri), '2026-12-11T03:43');
  const nextTue = nextSlot(fri);
  assert.equal(jst(nextTue), '2026-12-15T03:43');
  assert.equal((fri.getTime() - tue.getTime()) / 86_400_000, 3);
  assert.equal((nextTue.getTime() - fri.getTime()) / 86_400_000, 4);
});

test('予定：予定時刻ちょうど・直前の扱い。日付の境目（UTC と日本時間で日付が違う時間帯）', () => {
  assert.equal(jst(lastSlot(new Date('2026-12-11T03:43:00+09:00'))), '2026-12-11T03:43');
  assert.equal(jst(lastSlot(new Date('2026-12-11T03:42:00+09:00'))), '2026-12-08T03:43');
  assert.equal(jst(nextSlot(new Date('2026-12-11T03:43:00+09:00'))), '2026-12-15T03:43');
  // UTC 12/10 20:00 ＝ 日本時間 12/11 5:00（金曜）
  assert.equal(jst(lastSlot(new Date('2026-12-10T20:00:00Z'))), '2026-12-11T03:43');
});

test('scheduleEnabled：コメントの schedule は有効と見なさない', () => {
  assert.equal(scheduleEnabled("on:\n  # schedule:\n  #   - cron: '43 3 * * 2,5'\n  workflow_dispatch:\n"), false);
  assert.equal(scheduleEnabled("on:\n  schedule:\n    - cron: '43 3 * * 2,5'\n  workflow_dispatch:\n"), true);
});

// ---- 判定 ----

test('予定どおり成功：巡回OK。変化がなくても毎回出す', () => {
  const s = buildStatus(input());
  assert.equal(s.level, 'OK');
  assert.match(s.headline, /^巡回OK：確認待ち0件/);
  assert.equal(s.schedule.next_slot?.slice(0, 16), '2026-12-11T03:43');
});

test('遅れ：許容時間（24時間）以内なら警告しない。過ぎても成功が無ければ警告', () => {
  const late = buildStatus(input({ now: new Date('2026-12-09T03:00:00+09:00'), runs: [run('2026-12-04T18:43:00Z')] })); // 金曜の分だけ
  assert.equal(late.findings.some((f) => /予定/.test(f.text)), false);
  const missed = buildStatus(input({ now: new Date('2026-12-09T04:00:00+09:00'), runs: [run('2026-12-04T18:43:00Z')] }));
  assert.equal(missed.level, '警告');
  assert.match(missed.headline, /予定（2026-12-08 03:43）の巡回が、24時間たっても成功していません/);
});

test('遅れ：予定のあとに動いている実行があれば、止まっているとは言わない', () => {
  const s = buildStatus(input({ now: new Date('2026-12-09T04:00:00+09:00'), runs: [run('2026-12-04T18:43:00Z'), run('2026-12-08T18:00:00Z', { id: '2', status: 'in_progress', conclusion: null })] }));
  assert.equal(s.findings.some((f) => /予定/.test(f.text)), false);
});

test('前回の失敗・時間切れは警告。手動で取り直して成功すれば消える', () => {
  const failed = buildStatus(input({ runs: [run('2026-12-07T18:43:00Z', { conclusion: 'timed_out' })] }));
  assert.equal(failed.level, '警告');
  assert.match(failed.headline, /時間切れ/);
  const fixed = buildStatus(input({ runs: [run('2026-12-07T18:43:00Z', { conclusion: 'failure' }), run('2026-12-08T00:00:00Z', { id: '2', event: 'workflow_dispatch' })] }));
  assert.equal(fixed.level, 'OK');
});

test('途中で打ち切られた巡回は警告し、取り込み方を出す', () => {
  const s = buildStatus(input({ lastMeta: { run_id: '1', run_attempt: '1', base_commit: 'a'.repeat(40), event: 'schedule', target: { printer: null, max_urls: null }, outcome: '途中で打ち切り', counts: {}, started_at: '', finished_at: '' } }));
  assert.equal(s.level, '警告');
  assert.ok(s.findings.some((f) => /--run=/.test(f.text)));
});

test('長期間の未更新：定期なら5日、手動だけなら8日を超えたら警告', () => {
  const runs = [run('2026-12-01T18:43:00Z')]; // 12/2（水）3:43
  const scheduled = buildStatus(input({ now: new Date('2026-12-07T12:00:00+09:00'), runs })); // 5日と8時間後
  assert.ok(scheduled.findings.some((f) => /最後に成功した巡回が5日前/.test(f.text)));
  const manual = buildStatus(input({ scheduleEnabled: false, now: new Date('2026-12-07T12:00:00+09:00'), runs }));
  assert.equal(manual.findings.some((f) => /最後に成功した巡回/.test(f.text)), false);
  assert.equal(manual.schedule.next_slot, null);
  const manualLate = buildStatus(input({ scheduleEnabled: false, now: new Date('2026-12-11T12:00:00+09:00'), runs }));
  assert.ok(manualLate.findings.some((f) => /最後に成功した巡回が9日前/.test(f.text)));
});

test('GitHub を読めないときは「確かめていない」と出す（OKにしない）', () => {
  const s = buildStatus(input({ runs: null }));
  assert.equal(s.level, '注意');
  assert.ok(s.findings.some((f) => /確かめていません/.test(f.text)));
});

test('手動のみの印刷所は数えない。連続失敗・ページなし・30日以上取れていないURL・確認待ちを数える', () => {
  const s = buildStatus(
    input({
      state: [
        entry(),
        entry({ url: 'https://a.example/new/', content_hash: HASH_B, reviewed_hash: null }),
        entry({ url: 'https://a.example/err/', fetch_status: 'error', http_status: null, consecutive_failures: 3, last_fetched_at: '2026-10-18T21:16:00+09:00' }),
        entry({ url: 'https://a.example/gone/', fetch_status: 'not_found', http_status: 404, consecutive_failures: 1 }),
        entry({ url: 'https://m.example/x/', printer_id: 'm', fetch_status: 'error', consecutive_failures: 9, last_fetched_at: '2026-10-01T00:00:00+09:00' }),
      ],
    }),
  );
  assert.deepEqual(s.urls, { total: 4, pending: 1, failing: 1, repeated_failures: 1, not_found: 1, stale: 1 });
  assert.equal(s.printers.allowed, 1);
  assert.equal(s.printers.manual_only, 1);
  assert.equal(s.level, '注意');
  const md = renderMarkdown(s, input().printers);
  assert.match(md, /3回連続・最後に取れた日 2026-10-18/);
  assert.doesNotMatch(md, /m\.example/);
});

test('取り込み待ち：手元の記録より後に成功した巡回があれば知らせる', () => {
  const s = buildStatus(input({ state: [entry({ last_attempted_at: '2026-12-05T04:00:00+09:00', last_fetched_at: '2026-12-05T04:00:00+09:00' })] }));
  assert.equal(s.import_waiting, true);
  assert.match(s.headline, /取り込み待ち/);
  assert.equal(buildStatus(input()).import_waiting, false);
});
