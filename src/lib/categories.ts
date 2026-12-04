// トップの「加工・特典カテゴリ別の一覧」（仕様書40-2）。色と図柄は64-2（data-cat とキーで対応）
// 1件のフェアは、当てはまるカテゴリすべてに出す（元データは1件のまま。表示のために複製しない）。
// 判定に使うのは構造化された項目（processes・benefit_types）だけ。フェア名・説明文からは推測しない

import type { BenefitType, Fair } from './types.ts';

export interface FairCategory {
  /** アンカー（#cat-{key}）・色（data-cat）・図柄（public/icons/categories/{key}.svg）に使う */
  key: string;
  label: string;
  match: (fair: Fair) => boolean;
}

const hasProcess = (...ids: string[]) => (fair: Fair) => (fair.processes ?? []).some((p) => ids.includes(p));
const hasBenefit = (...types: BenefitType[]) => (fair: Fair) => (fair.benefit_types ?? []).some((b) => types.includes(b));

/**
 * カテゴリの順番：加工 → 特典。最後に「その他」（OTHER_CATEGORY）。
 * 「特色・カラー・RGB印刷」は加工の特色印刷・本文色刷りだけで判定する。
 * color_modes・rgb_supported は「RGB入稿もできる」という本の条件・対応可否で、フェアの中身ではないため使わない
 */
export const FAIR_CATEGORIES: FairCategory[] = [
  { key: 'foil', label: '箔押し', match: hasProcess('foil', 'blind_emboss', 'emboss', 'deboss') },
  { key: 'special-paper', label: '特殊紙', match: hasProcess('special_paper') },
  { key: 'pp', label: 'PP加工', match: hasProcess('pp', 'matte_pp', 'hologram_pp', 'special_pp') },
  { key: 'endpaper', label: '遊び紙', match: hasProcess('endpaper') },
  // 2026-12-04：旧「角丸・型抜き・小口」（cutting-edge）を3つに分けた（仕様書40-2・64-2）
  { key: 'round-corner', label: '角丸', match: hasProcess('round_corner') },
  { key: 'die-cut-other', label: '型抜き・その他', match: hasProcess('die_cut', 'perforation', 'hole_punch') },
  { key: 'book-edge', label: '小口', match: hasProcess('edge_dyeing', 'edge_printing') },
  { key: 'color-printing', label: '特色・カラー・RGB印刷', match: hasProcess('spot_color_printing', 'color_body') },
  { key: 'free-process', label: '加工無料', match: hasBenefit('free_process') },
  { key: 'free-option', label: 'オプション無料', match: hasBenefit('free_option') },
  { key: 'free-paper', label: '用紙変更無料', match: hasBenefit('free_paper_upgrade') },
  { key: 'discount', label: '割引', match: hasBenefit('discount') },
  { key: 'points', label: 'ポイント', match: hasBenefit('points') },
  { key: 'novelty', label: 'ノベルティ', match: hasBenefit('novelty') },
  { key: 'limited', label: '限定商品・セット', match: hasBenefit('limited_product', 'limited_set') },
];

/** どのカテゴリにも当たらないフェアだけの受け皿 */
export const OTHER_CATEGORY: FairCategory = {
  key: 'other',
  label: 'その他',
  match: (fair) => !FAIR_CATEGORIES.some((c) => c.match(fair)),
};

/** 分割前の旧カテゴリのアンカー。分割後の3つのうち、最初に表示される見出しの位置に残す（仕様書40-2） */
export const LEGACY_ANCHORS: { key: string; splitInto: string[] }[] = [
  { key: 'cutting-edge', splitInto: ['round-corner', 'die-cut-other', 'book-edge'] },
];

/** フェアが当てはまるカテゴリ（定義の順。どれにも当たらなければ「その他」だけ） */
export function categoriesOf(fair: Fair): FairCategory[] {
  const hits = FAIR_CATEGORIES.filter((c) => c.match(fair));
  return hits.length > 0 ? hits : [OTHER_CATEGORY];
}

/**
 * 代表カテゴリ（チケット・カードの色と図柄。仕様書64-2）。
 * 定義の順が「加工 → 特典」なので、最初に当たるものが「加工優先・表示順」の代表になる。
 * prefer を渡すと、そのカテゴリに当たる場合はそれを優先する（カテゴリ別ページ用）
 */
export function representativeCategory(fair: Fair, prefer?: string): FairCategory {
  const hits = categoriesOf(fair);
  return (prefer && hits.find((c) => c.key === prefer)) || hits[0];
}

/** 表示する見出しのキーの並びから、旧アンカーを置く見出しのキーを決める（旧キー → 置き場所） */
export function legacyAnchorHosts(shownKeys: string[]): Map<string, string> {
  const hosts = new Map<string, string>();
  for (const { key, splitInto } of LEGACY_ANCHORS) {
    const host = shownKeys.find((k) => splitInto.includes(k));
    if (host) hosts.set(host, key);
  }
  return hosts;
}

export interface CategoryGroup<T> {
  category: FairCategory;
  items: T[];
}

/**
 * フェアをカテゴリ別に分ける。
 * - 並び順は受け取った順のまま（各タブの並び順を保つ）
 * - 1つのカテゴリの中で同じフェアは1回だけ
 * - 0件のカテゴリは返さない
 * 総件数は fairs.length（重複なし）。各カテゴリの件数の合計はそれより多くなることがある
 */
export function groupByCategory<T>(fairs: Fair[], toItem: (fair: Fair) => T): CategoryGroup<T>[] {
  const unique = [...new Map(fairs.map((f) => [f.fair_id, f])).values()];
  return [...FAIR_CATEGORIES, OTHER_CATEGORY]
    .map((category) => ({ category, items: unique.filter(category.match).map(toItem) }))
    .filter((group) => group.items.length > 0);
}
