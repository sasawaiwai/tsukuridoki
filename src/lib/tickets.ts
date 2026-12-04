// トップのチケット（仕様書64-4）。タブの一覧の上に、選んだフェアを最大4件だけチケットの形で出す。
// チケットに出したフェアも、下のカテゴリ別一覧にはそのまま残す（網羅性のため）

import type { DateString, Fair } from './types.ts';
import { deadlineDate, effectiveFrom, getStatus, isAlwaysAvailable, timingType } from './period.ts';
import { categoriesOf, representativeCategory } from './categories.ts';
import { formatJpDate } from './fair-display.ts';

export const TICKET_COUNT = 4;
/** 「開催中」の枠の数（終了間近・新着）。半分ずつ */
const HALF = TICKET_COUNT / 2;

/** 同順位をIDで安定させる */
const byId = (a: Fair, b: Fair) => a.fair_id.localeCompare(b.fair_id);

/**
 * チケットに出すフェアを選ぶ。fairs はそのタブで選ばれたフェア（タブの並び順のままでよい）。
 * - 開催中（now）：終了日が確定した開催中から終了日の近い順に2件＋残りの開催中から掲載日の新しい順に2件。
 *   重複しない。片方が足りなければもう片方で補い、全体が4件未満なら実数。
 *   終了日未定・通年常設・定期開催は終了間近の枠に入れない（新着の枠には入りうる）。開催前・終了済みは入れない
 * - 新着（new）：新着（30日以内）を掲載日の新しい順に最大4件
 * - ほかのタブ：出さない
 */
export function pickTickets(view: string, fairs: Fair[], today: DateString): Fair[] {
  if (view === 'new') {
    return [...fairs].sort((a, b) => b.published_at.localeCompare(a.published_at) || byId(a, b)).slice(0, TICKET_COUNT);
  }
  if (view !== 'now') return [];

  const active = [...new Map(fairs.map((f) => [f.fair_id, f])).values()].filter((f) => getStatus(f, today) === 'active');
  const ending = active
    .filter((f) => !isAlwaysAvailable(f) && deadlineDate(f, today) !== null)
    .sort((a, b) => deadlineDate(a, today)!.localeCompare(deadlineDate(b, today)!) || byId(a, b));
  const newest = [...active].sort((a, b) => b.published_at.localeCompare(a.published_at) || byId(a, b));

  const picked: Fair[] = [];
  const take = (pool: Fair[], n: number) => {
    for (const f of pool) {
      if (picked.length >= TICKET_COUNT || n <= 0) break;
      if (picked.includes(f)) continue;
      picked.push(f);
      n -= 1;
    }
  };
  take(ending, HALF);
  take(newest, HALF);
  // 足りない分を補う（新着の枠が足りなければ終了間近から、その逆も）
  take(ending, TICKET_COUNT);
  take(newest, TICKET_COUNT);
  // 表示は「終了間近 → 新着」の順のまま
  return picked;
}

export interface TicketModel {
  href: string;
  name: string;
  printer: string;
  benefit: string;
  label: { kind: string; text: string } | null;
  /** 代表カテゴリ（色帯・図柄） */
  category: { key: string; label: string };
  /** 当てはまるカテゴリの名前（最大4つ＋残りの数） */
  tags: string[];
  hiddenTagCount: number;
  /** 半券の小さい見出しと大きい文字（例：終了日／12/8） */
  stubLabel: string;
  stubValue: string;
}

const TAG_LIMIT = 4;

/** 半券の表示：終了日・次の入稿日・開始日・常設など */
export function ticketStub(fair: Fair, today: DateString): { label: string; value: string } {
  const type = timingType(fair);
  if (type === 'ongoing') return { label: '期間', value: '常設' };
  if (type === 'recurring') return { label: '期間', value: '定期' };
  const short = (d: DateString) => formatJpDate(d).replace('月', '/').replace('日', '');
  if (getStatus(fair, today) === 'upcoming') {
    const from = effectiveFrom(fair);
    return from ? { label: type === 'specific_dates' ? '次の入稿日' : '開始日', value: short(from) } : { label: '開始日', value: '未定' };
  }
  const deadline = deadlineDate(fair, today);
  if (type === 'specific_dates') return { label: '次の入稿日', value: deadline ? short(deadline) : '未定' };
  return { label: '終了日', value: deadline ? short(deadline) : '未定' };
}

export function toTicketModel(
  fair: Fair,
  card: { href: string; name: string; printer: string; benefit: string; label: { kind: string; text: string } | null },
  today: DateString,
): TicketModel {
  const rep = representativeCategory(fair);
  const names = categoriesOf(fair).map((c) => c.label);
  const stub = ticketStub(fair, today);
  return {
    href: card.href,
    name: card.name,
    printer: card.printer,
    benefit: card.benefit,
    label: card.label,
    category: { key: rep.key, label: rep.label },
    tags: names.slice(0, TAG_LIMIT),
    hiddenTagCount: Math.max(0, names.length - TAG_LIMIT),
    stubLabel: stub.label,
    stubValue: stub.value,
  };
}

/** チケットの並びの上に出す短い説明 */
export function ticketHeading(view: string): string {
  return view === 'new' ? '新着のフェア' : '終了間近 ＋ 新着';
}
