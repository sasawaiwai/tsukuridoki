// 加工・特典から探す（仕様書64-5）：入口 /dojin/category/ と、カテゴリ別 /dojin/category/{key}/
// ページを作る条件・載せる範囲・並び順は属性別ページ（53-2・決定事項B）と同じ

import type { DateString, Fair } from './types.ts';
import { ALL_CATEGORIES, type FairCategory } from './categories.ts';
import { isExpired } from './search.ts';

export const CATEGORY_INDEX_HREF = '/dojin/category/';
export const categoryHref = (key: string) => `${CATEGORY_INDEX_HREF}${key}/`;

export interface CategoryEntry {
  category: FairCategory;
  /** 開催中・開催前の件数（入口のカードに出す） */
  openCount: number;
  /** ページがあるか（終了済みを含めて1件以上） */
  hasPage: boolean;
}

/** 16種すべて（定義の順）。0件でも入口のカードは出す */
export function categoryEntries(fairs: Fair[], today: DateString): CategoryEntry[] {
  return ALL_CATEGORIES.map((category) => {
    const hits = fairs.filter(category.match);
    return {
      category,
      openCount: hits.filter((f) => !isExpired(f, today)).length,
      hasPage: hits.length > 0,
    };
  });
}

/** カテゴリ別ページを作るカテゴリ：フェアが1件以上（終了済みを含む）あるものだけ */
export function categoryPageKeys(fairs: Fair[]): FairCategory[] {
  return ALL_CATEGORIES.filter((c) => fairs.some(c.match));
}
