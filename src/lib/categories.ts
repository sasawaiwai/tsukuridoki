// トップの「加工・特典カテゴリ別の一覧」（仕様書40-2）。色と図柄は64-2（data-cat とキーで対応）
// 1件のフェアは、当てはまるカテゴリすべてに出す（元データは1件のまま。表示のために複製しない）。
// 判定に使うのは構造化された項目（processes・benefit_types）だけ。フェア名・説明文からは推測しない

import type { BenefitType, Fair } from './types.ts';

export interface FairCategory {
  /** アンカー（#cat-{key}）・色（data-cat）・図柄（public/icons/categories/{key}.svg）・ページ（/dojin/category/{key}/）に使う */
  key: string;
  label: string;
  /** 判定に使う加工・特典の値（検索ページへのリンクにも使う）。「その他」はどちらもなし */
  processes?: string[];
  benefits?: BenefitType[];
  match: (fair: Fair) => boolean;
}

const byProcess = (key: string, label: string, processes: string[]): FairCategory => ({
  key,
  label,
  processes,
  match: (fair) => (fair.processes ?? []).some((p) => processes.includes(p)),
});
const byBenefit = (key: string, label: string, benefits: BenefitType[]): FairCategory => ({
  key,
  label,
  benefits,
  match: (fair) => (fair.benefit_types ?? []).some((b) => benefits.includes(b)),
});

/**
 * カテゴリの順番：加工 → 特典。最後に「その他」（OTHER_CATEGORY）。
 * 「特色・カラー・RGB印刷」は加工の特色印刷・本文色刷りだけで判定する。
 * color_modes・rgb_supported は「RGB入稿もできる」という本の条件・対応可否で、フェアの中身ではないため使わない
 */
export const FAIR_CATEGORIES: FairCategory[] = [
  byProcess('foil', '箔押し', ['foil', 'blind_emboss', 'emboss', 'deboss']),
  byProcess('special-paper', '特殊紙', ['special_paper']),
  byProcess('pp', 'PP加工', ['pp', 'matte_pp', 'hologram_pp', 'special_pp']),
  byProcess('endpaper', '遊び紙', ['endpaper']),
  // 2026-12-04：旧「角丸・型抜き・小口」（cutting-edge）を3つに分けた（仕様書40-2・64-2）
  byProcess('round-corner', '角丸', ['round_corner']),
  byProcess('die-cut-other', '型抜き・その他', ['die_cut', 'perforation', 'hole_punch']),
  byProcess('book-edge', '小口', ['edge_dyeing', 'edge_printing']),
  byProcess('color-printing', '特色・カラー・RGB印刷', ['spot_color_printing', 'color_body']),
  byBenefit('free-process', '加工無料', ['free_process']),
  byBenefit('free-option', 'オプション無料', ['free_option']),
  byBenefit('free-paper', '用紙変更無料', ['free_paper_upgrade']),
  byBenefit('discount', '割引', ['discount']),
  byBenefit('points', 'ポイント', ['points']),
  byBenefit('novelty', 'ノベルティ', ['novelty']),
  byBenefit('limited', '限定商品・セット', ['limited_product', 'limited_set']),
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

/** 全16種（定義の順＋その他） */
export const ALL_CATEGORIES: FairCategory[] = [...FAIR_CATEGORIES, OTHER_CATEGORY];

/** 1つの加工が属するカテゴリのキー（加工チップの色。仕様書64-2）。どれにも属さなければ other */
export function processCategoryKey(processId: string): string {
  return FAIR_CATEGORIES.find((c) => c.processes?.includes(processId))?.key ?? OTHER_CATEGORY.key;
}

/** カテゴリの条件で絞った検索ページのクエリ（「条件を組み合わせて探す」用）。その他は条件なし */
export function categorySearchQuery(category: FairCategory): string {
  if (category.processes) return `?process=${category.processes.join(',')}`;
  if (category.benefits) return `?benefit=${category.benefits.join(',')}`;
  return '';
}
