// ナビゲーションのリンク先（リンク先を変えるときはここだけ直す）

export interface NavLink {
  label: string;
  href: string;
  /** 幅が足りず2行に折れるときの区切り（ヘッダーのナビ用。つなげると label と同じ） */
  parts?: string[];
}

export const SEARCH_HREF = '/dojin/fairs/';

export const HEADER_LINKS: NavLink[] = [
  { label: 'フェアを探す', href: '/dojin/', parts: ['フェアを', '探す'] },
  // 2026-12-04 追加（仕様書64-5）
  { label: '加工・特典', href: '/dojin/category/', parts: ['加工・', '特典'] },
  { label: '印刷所一覧', href: '/dojin/printer/', parts: ['印刷所', '一覧'] },
  { label: 'このサイトについて', href: '/about/', parts: ['このサイト', 'について'] },
];

export const FOOTER_LINKS: NavLink[] = [
  { label: '運営者情報', href: '/about/' },
  { label: '掲載方針', href: '/policy/' },
  { label: 'プライバシーポリシー', href: '/privacy/' },
  { label: '免責事項', href: '/disclaimer/' },
  { label: 'お問い合わせ', href: '/contact/' },
];

/** 一覧ページ（6つの見方と更新。timing-design 3章）。トップのタブもこの順に並べる */
export const LIST_PAGES = {
  new: { label: '新着', href: '/dojin/new/' },
  now: { label: '開催中', href: '/dojin/now/' },
  'this-month': { label: '今月使える', href: '/dojin/this-month/' },
  'next-month': { label: '来月使える', href: '/dojin/next-month/' },
  'this-year': { label: '年内使える', href: '/dojin/this-year/' },
  ongoing: { label: '通年・常設', href: '/dojin/ongoing/' },
  updated: { label: '更新されたフェア', href: '/dojin/updated/' },
} satisfies Record<string, NavLink>;

/** トップのタブ（この順に並べる。最初が初期表示） */
export const TAB_VIEWS = ['now', 'new', 'this-month', 'next-month', 'this-year', 'ongoing'] as const;

/** トップの「フェアを見る」（タブとカテゴリへの移動の上）。一覧の「タブ・カテゴリへ戻る」の戻り先 */
export const FAIRS_SECTION_ID = 'fairs';

/** トップのタブ用の部品ページ（一覧と同じ見方の定義から作る。sitemap・検索エンジンの対象外） */
export const tabFragmentHref = (view: string) => `/dojin/tab/${view}/`;

export const PRINTERS_HREF = '/dojin/printer/';

/** 加工から印刷所を探す（装丁逆引き） */
export const FINISHING_HREF = '/dojin/finishing/';

/**
 * 加工・特典から探す。
 * 加工以外（印刷方式・特典）も含むため、リンク先は検索ページのクエリで受ける
 */
export const POPULAR_PROCESS_LINKS: NavLink[] = [
  { label: '箔押し', href: `${SEARCH_HREF}?process=foil` },
  { label: '特殊紙', href: `${SEARCH_HREF}?process=special_paper` },
  { label: '割引', href: `${SEARCH_HREF}?benefit=discount` },
  { label: 'PP加工', href: `${SEARCH_HREF}?process=pp,matte_pp,hologram_pp,special_pp` },
  { label: '遊び紙', href: `${SEARCH_HREF}?process=endpaper` },
  { label: '用紙変更', href: `${SEARCH_HREF}?benefit=free_paper_upgrade` },
  { label: '小口染め', href: `${SEARCH_HREF}?process=edge_dyeing` },
  { label: 'その他', href: SEARCH_HREF },
];
