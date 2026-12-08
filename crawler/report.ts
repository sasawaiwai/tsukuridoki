// 巡回の状況レポート（読み取りだけ。巡回・取り込み・データの書き換えはしない）
//   npm run report                       画面に出す（GitHub の実行記録は gh で読む）
//   npm run report -- --out=<file.md>    Markdown に書き出す（リポジトリの外を指定する。末尾が / ならそのフォルダに 巡回レポート_日付.md）
//   npm run report -- --json=<file>      状態を JSON に書き出す（ほかの画面から読むため）
//   npm run report -- --notify           Mac の通知センターに1行で知らせる
//   npm run report -- --offline          GitHub を読まずに、手元の記録だけで作る
// 変化がなくても毎回「巡回OK」と出す。止まっている・来ていないときは目立つ警告にする（「何も来ない」をなくす）

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readYamlDir } from '../src/lib/data.ts';
import type { Printer } from '../src/lib/types.ts';
import { ARTIFACT_NAME, META_FILE, type CrawlMeta } from './import.ts';
import { isPending } from './review.ts';
import { loadState, nowJst, type StateEntry } from './state.ts';

/** 定期巡回の予定（crawl.yml の schedule と同じ。日本時間） */
export const SCHEDULE = {
  /** 0＝日曜。火曜・金曜 */
  weekdays: [2, 5],
  hour: 3,
  minute: 43,
  /** GitHub の遅れを見込んだ許容時間（Deploy の実測で最大21時間の遅れ） */
  graceHours: 24,
};
/** 定期巡回が無いとき（手動だけ）に「止まっている」とみなす日数（以前の週1回の案と同じ） */
export const MANUAL_STALE_DAYS = 8;
/** 長いあいだ取れていないURLとみなす日数（30日ごとの再確認にあわせる） */
export const URL_STALE_DAYS = 30;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const JST = 9 * HOUR;

export interface RunInfo {
  id: string;
  /** schedule（定期）・workflow_dispatch（手動） */
  event: string;
  /** queued・in_progress・completed */
  status: string;
  /** success・failure・cancelled・timed_out など（終わっていなければ null） */
  conclusion: string | null;
  created_at: string;
  url: string;
}

export type Level = 'OK' | '注意' | '警告';

export interface Finding {
  level: Exclude<Level, 'OK'>;
  text: string;
}

export interface ReportStatus {
  generated_at: string;
  level: Level;
  headline: string;
  schedule: { enabled: boolean; last_slot: string | null; next_slot: string | null };
  last_run: { id: string; event: string; result: string; created_at: string; url: string } | null;
  last_success: { id: string; created_at: string } | null;
  last_counts: Record<string, number> | null;
  printers: { allowed: number; manual_only: number; other: number; suspended: number };
  urls: { total: number; pending: number; failing: number; repeated_failures: number; not_found: number; stale: number };
  import_waiting: boolean;
  findings: Finding[];
  /** 名前・URLの一覧（Markdown にだけ使う） */
  lists: { repeated: StateEntry[]; notFound: StateEntry[]; stale: StateEntry[] };
}

/** 日本時間の日時の文字列（例：2026-12-08 03:43） */
const jst = (d: Date) => nowJst(d).slice(0, 16).replace('T', ' ');

/** now 以前で最も新しい予定時刻 */
export function lastSlot(now: Date): Date {
  for (let back = 0; back <= 7; back++) {
    const local = new Date(now.getTime() + JST - back * DAY);
    const slot = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), SCHEDULE.hour, SCHEDULE.minute) - JST;
    if (SCHEDULE.weekdays.includes(local.getUTCDay()) && slot <= now.getTime()) return new Date(slot);
  }
  throw new Error('予定の曜日がありません');
}

/** now より後で最も早い予定時刻 */
export function nextSlot(now: Date): Date {
  for (let ahead = 0; ahead <= 7; ahead++) {
    const local = new Date(now.getTime() + JST + ahead * DAY);
    const slot = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), SCHEDULE.hour, SCHEDULE.minute) - JST;
    if (SCHEDULE.weekdays.includes(local.getUTCDay()) && slot > now.getTime()) return new Date(slot);
  }
  throw new Error('予定の曜日がありません');
}

/** crawl.yml で schedule が有効か（コメントになっていないか） */
export function scheduleEnabled(workflowText: string): boolean {
  return /^\s*schedule:/m.test(workflowText.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n'));
}

const RESULT_LABELS: Record<string, string> = {
  success: '成功',
  failure: '失敗',
  cancelled: '取り消し',
  timed_out: '時間切れ',
  startup_failure: '起動失敗',
};

export interface ReportInput {
  now: Date;
  scheduleEnabled: boolean;
  /** null：GitHub の実行記録を読めなかった（--offline を含む） */
  runs: RunInfo[] | null;
  /** 最後に終わった実行の meta.json（読めなければ null） */
  lastMeta: CrawlMeta | null;
  state: StateEntry[];
  printers: Printer[];
}

export function buildStatus(input: ReportInput): ReportStatus {
  const { now, state, printers } = input;
  const findings: Finding[] = [];
  const policy = new Map(printers.map((p) => [p.printer_id, p.crawl_policy]));
  const allowed = (e: StateEntry) => policy.get(e.printer_id) === 'allowed';
  const targets = state.filter(allowed); // 手動のみ（manual_only）などの印刷所は数えない

  // ---- 実行記録 ----
  const runs = input.runs ?? [];
  const finished = runs.filter((r) => r.status === 'completed').sort((a, b) => b.created_at.localeCompare(a.created_at));
  const lastRun = finished[0] ?? null;
  const lastSuccess = finished.find((r) => r.conclusion === 'success') ?? null;
  const slot = input.scheduleEnabled ? lastSlot(now) : null;

  if (input.runs === null) findings.push({ level: '注意', text: 'GitHub の実行記録を読んでいません（--offline、または gh で読めませんでした）。巡回が動いているかは確かめていません' });
  else {
    if (lastRun && lastRun.conclusion !== 'success') {
      findings.push({ level: '警告', text: `最後の巡回が「${RESULT_LABELS[lastRun.conclusion ?? ''] ?? lastRun.conclusion}」で終わっています（${jst(new Date(lastRun.created_at))}・${lastRun.event === 'schedule' ? '定期' : '手動'}）` });
    }
    if (slot) {
      const due = slot.getTime() + SCHEDULE.graceHours * HOUR;
      const done = finished.some((r) => r.conclusion === 'success' && Date.parse(r.created_at) >= slot.getTime());
      const running = runs.some((r) => r.status !== 'completed' && Date.parse(r.created_at) >= slot.getTime());
      if (!done && !running && now.getTime() > due) {
        findings.push({ level: '警告', text: `予定（${jst(slot)}）の巡回が、${SCHEDULE.graceHours}時間たっても成功していません。定期実行が止まっている可能性があります` });
      }
    }
    const staleDays = input.scheduleEnabled ? 4 + SCHEDULE.graceHours / 24 : MANUAL_STALE_DAYS; // 定期なら最長の間隔（金→火の4日）＋遅れ
    if (!lastSuccess) findings.push({ level: '警告', text: '成功した巡回の記録がありません' });
    else if (now.getTime() - Date.parse(lastSuccess.created_at) > staleDays * DAY) {
      findings.push({ level: '警告', text: `最後に成功した巡回が${Math.floor((now.getTime() - Date.parse(lastSuccess.created_at)) / DAY)}日前です（${jst(new Date(lastSuccess.created_at))}）` });
    }
  }
  if (input.lastMeta?.outcome === '途中で打ち切り') findings.push({ level: '警告', text: '最後の巡回は途中で打ち切られました（回り終えた印刷所の分だけ取り込めます：npm run crawl:import -- --run=<実行ID>）' });

  // ---- 巡回の記録（手元の state.yaml） ----
  const failing = targets.filter((e) => e.fetch_status === 'error' || e.fetch_status === 'blocked');
  const repeated = targets.filter((e) => e.consecutive_failures >= 2);
  const notFound = targets.filter((e) => e.fetch_status === 'not_found');
  const stale = targets.filter((e) => !e.last_fetched_at || now.getTime() - Date.parse(e.last_fetched_at) > URL_STALE_DAYS * DAY);
  const pending = targets.filter(isPending);
  if (repeated.length > 0) findings.push({ level: '注意', text: `続けて取れていないURLが${repeated.length}件あります（2回以上）` });
  if (notFound.length > 0) findings.push({ level: '注意', text: `ページが見つからないURLが${notFound.length}件あります（終了・削除の可能性）` });
  if (stale.length > 0) findings.push({ level: '注意', text: `${URL_STALE_DAYS}日以上取れていないURLが${stale.length}件あります` });

  // 取り込み待ち：手元の記録より後に成功した巡回がある
  const localLatest = targets.map((e) => e.last_attempted_at ?? e.last_fetched_at ?? '').sort().at(-1) ?? '';
  const importWaiting = Boolean(lastSuccess && (!localLatest || Date.parse(lastSuccess.created_at) > Date.parse(localLatest) + HOUR));

  const level: Level = findings.some((f) => f.level === '警告') ? '警告' : findings.length > 0 ? '注意' : 'OK';
  const headline =
    level === '警告'
      ? `巡回に問題があります：${findings.find((f) => f.level === '警告')!.text}`
      : `巡回OK：確認待ち${pending.length}件${importWaiting ? '・取り込み待ちの巡回結果あり' : ''}`;

  return {
    generated_at: nowJst(now),
    level,
    headline,
    schedule: { enabled: input.scheduleEnabled, last_slot: slot ? nowJst(slot) : null, next_slot: input.scheduleEnabled ? nowJst(nextSlot(now)) : null },
    last_run: lastRun ? { id: lastRun.id, event: lastRun.event, result: RESULT_LABELS[lastRun.conclusion ?? ''] ?? String(lastRun.conclusion), created_at: lastRun.created_at, url: lastRun.url } : null,
    last_success: lastSuccess ? { id: lastSuccess.id, created_at: lastSuccess.created_at } : null,
    last_counts: input.lastMeta?.counts ?? null,
    printers: {
      allowed: printers.filter((p) => p.crawl_policy === 'allowed').length,
      manual_only: printers.filter((p) => p.crawl_policy === 'manual_only').length,
      other: printers.filter((p) => p.crawl_policy !== 'allowed' && p.crawl_policy !== 'manual_only').length,
      suspended: printers.filter((p) => p.service_suspended).length,
    },
    urls: { total: targets.length, pending: pending.length, failing: failing.length, repeated_failures: repeated.length, not_found: notFound.length, stale: stale.length },
    import_waiting: importWaiting,
    findings,
    lists: { repeated, notFound, stale },
  };
}

export function renderMarkdown(s: ReportStatus, printers: Printer[]): string {
  const name = new Map(printers.map((p) => [p.printer_id, p.name]));
  const when = (iso: string) => jst(new Date(iso));
  const lines = [
    `# ツクリドキ 巡回レポート ${s.generated_at.slice(0, 16).replace('T', ' ')}`,
    '',
    `**${s.level === 'OK' ? '✅' : s.level === '注意' ? '🟡' : '🔴'} ${s.headline}**`,
    '',
    '## 巡回',
    '',
    `- 定期巡回：${s.schedule.enabled ? `火曜・金曜 ${String(SCHEDULE.hour).padStart(2, '0')}:${String(SCHEDULE.minute).padStart(2, '0')}（次回：${s.schedule.next_slot!.slice(0, 16).replace('T', ' ')}）` : '未有効（手動のみ）'}`,
    `- 最後の巡回：${s.last_run ? `${when(s.last_run.created_at)}・${s.last_run.event === 'schedule' ? '定期' : '手動'}・${s.last_run.result}（${s.last_run.url}）` : 'なし（または未確認）'}`,
    `- 最後に成功した巡回：${s.last_success ? when(s.last_success.created_at) : 'なし（または未確認）'}`,
    `- 最後の巡回の結果：${s.last_counts ? Object.entries(s.last_counts).map(([k, v]) => `${k} ${v}`).join(' / ') : '未確認'}`,
    `- 対象：自動巡回 ${s.printers.allowed}社（うち休止中 ${s.printers.suspended}社）・手動のみ ${s.printers.manual_only}社（巡回しない）`,
    `- 取り込み：${s.import_waiting ? '取り込み待ちの巡回結果があります（npm run crawl:import）' : '取り込み待ちはありません'}`,
    '',
    '## 確認すること',
    '',
    `- 確認待ち：${s.urls.pending}件（npm run review -- list）`,
    `- 取得に失敗：${s.urls.failing}件（うち2回以上続けて ${s.urls.repeated_failures}件）`,
    `- ページなし：${s.urls.not_found}件`,
    `- ${URL_STALE_DAYS}日以上取れていない：${s.urls.stale}件`,
    '',
  ];
  if (s.findings.length > 0) {
    lines.push('## お知らせ', '', ...s.findings.map((f) => `- ${f.level === '警告' ? '🔴' : '🟡'} ${f.text}`), '');
  }
  const urlList = (title: string, entries: StateEntry[], extra: (e: StateEntry) => string) => {
    if (entries.length === 0) return;
    lines.push(`### ${title}`, '', ...entries.map((e) => `- ${name.get(e.printer_id) ?? e.printer_id}　${extra(e)}${e.url}`), '');
  };
  urlList('続けて取れていないURL', s.lists.repeated, (e) => `${e.consecutive_failures}回連続・最後に取れた日 ${e.last_fetched_at?.slice(0, 10) ?? 'なし'}　`);
  urlList('ページが見つからないURL', s.lists.notFound, () => '');
  urlList(`${URL_STALE_DAYS}日以上取れていないURL`, s.lists.stale, (e) => `最後に取れた日 ${e.last_fetched_at?.slice(0, 10) ?? 'なし'}　`);
  return lines.join('\n');
}

// ---- CLI ----

function gh(args: string[]): string | null {
  const r = spawnSync('gh', args, { encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}

function readRuns(): RunInfo[] | null {
  const out = gh(['run', 'list', '--workflow', 'crawl.yml', '--limit', '20', '--json', 'databaseId,event,status,conclusion,createdAt,url']);
  if (out === null) return null;
  return (JSON.parse(out) as { databaseId: number; event: string; status: string; conclusion: string; createdAt: string; url: string }[]).map((r) => ({
    id: String(r.databaseId),
    event: r.event,
    status: r.status,
    conclusion: r.conclusion || null,
    created_at: r.createdAt,
    url: r.url,
  }));
}

function readMeta(runId: string): CrawlMeta | null {
  const dir = mkdtempSync(join(tmpdir(), 'tsukuridoki-report-'));
  try {
    if (gh(['run', 'download', runId, '--name', ARTIFACT_NAME, '--dir', dir]) === null) return null;
    const file = join(dir, META_FILE);
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as CrawlMeta) : null;
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function notify(title: string, text: string): void {
  // 標準の osascript だけを使う（外部サービスには送らない）。文字列は AppleScript の引数で渡す
  spawnSync('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', title, text]);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      json: { type: 'string' },
      notify: { type: 'boolean', default: false },
      offline: { type: 'boolean', default: false },
      now: { type: 'string' },
    },
  });
  const now = values.now ? new Date(values.now) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('--now の日時が読めません');
  const printers = readYamlDir<Printer>('printers').map((f) => f.data);
  const runs = values.offline ? null : readRuns();
  const lastRun = runs?.filter((r) => r.status === 'completed').sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const status = buildStatus({
    now,
    scheduleEnabled: scheduleEnabled(readFileSync(join(process.cwd(), '.github', 'workflows', 'crawl.yml'), 'utf8')),
    runs,
    lastMeta: lastRun ? readMeta(lastRun.id) : null,
    state: loadState(),
    printers,
  });

  const markdown = renderMarkdown(status, printers);
  if (values.out) writeFileSync(values.out.endsWith('/') ? join(values.out, `巡回レポート_${nowJst(now).slice(0, 10)}.md`) : values.out, `${markdown}\n`);
  else console.log(markdown);
  if (values.json) {
    const { lists: _lists, ...rest } = status;
    writeFileSync(values.json, `${JSON.stringify(rest, null, 2)}\n`);
  }
  if (values.notify) notify(status.level === '警告' ? 'ツクリドキ 巡回：要確認' : 'ツクリドキ 巡回', status.headline);
}

if (import.meta.main) await main();
