// 加工から印刷所を探す（装丁逆引き。/dojin/finishing/）の検索処理。ビルド時・ブラウザ・テストで共用する。
// データは data/finishing/search.json（印刷所×加工の個別対応だけ。併用できるかは判定しない）

export type OfferStatus = 'confirmed' | 'conditional';

export const OFFER_STATUS_LABELS: Record<OfferStatus, string> = {
  confirmed: '個別対応あり',
  conditional: '条件あり・要相談',
};

export interface FinishingTerm {
  id: string;
  name: string;
  group: string;
  /** 一覧で下にぶら下げる先（見た目だけ。検索では使わない） */
  broader?: string;
  /** この加工を選んだとき、一緒に見る加工。書かれたものだけを見て、その先の includes はたどらない */
  includes?: string[];
  /** 加工マスター（processes.yaml）の同じ加工。関連フェアを出すのに使う */
  process?: string;
}

export interface FinishingOffer {
  printer: string;
  term: string;
  status: OfferStatus;
  /** 部位ごとの状態。空なら部位は不明（部位を指定した検索には出さない） */
  parts: Record<string, OfferStatus>;
}

export interface FinishingData {
  as_of: string;
  version: string;
  notice: string;
  groups: { id: string; name: string }[];
  parts: { id: string; name: string }[];
  terms: FinishingTerm[];
  /** 調査済みの印刷所だけ。ここにない掲載印刷所は「未確認」（非対応ではない） */
  printers: { id: string; url: string }[];
  offers: FinishingOffer[];
}

/** 画面での分類だけを変える加工（IDやデータは変えない）。特色印刷は表紙・表紙内側にもかかるため「色・インキ」に置く */
const DISPLAY_GROUPS: Record<string, string> = { spot_color_printing: 'print_color' };
export const displayGroup = (term: FinishingTerm): string => DISPLAY_GROUPS[term.id] ?? term.group;

// ---- 検索 ----

export type FinishingMode = 'and' | 'or';

export interface Selection {
  term: string;
  part?: string;
}

export interface FinishingQuery {
  selections: Selection[];
  mode: FinishingMode;
  /** 「個別対応あり」の加工だけで判定する */
  confirmedOnly: boolean;
}

export interface FinishingIndex {
  data: FinishingData;
  terms: Map<string, FinishingTerm>;
  /** 印刷所 → 加工 → 対応データ */
  offers: Map<string, Map<string, FinishingOffer>>;
}

/** 結果に出す理由の1行。status は部位を指定していればその部位の状態 */
export interface Hit {
  term: string;
  status: OfferStatus;
  parts: Record<string, OfferStatus>;
}

export interface SelectionMatch {
  selection: Selection;
  status: OfferStatus;
  /** 選んだ加工そのもの → 含めた加工（includes の順） */
  hits: Hit[];
}

export interface PrinterResult {
  printer: string;
  matches: SelectionMatch[];
  /** 選んだ加工のうち、対応情報が見つからなかったもの（「どれかに対応」のときだけ。非対応という意味ではない） */
  missing: Selection[];
}

export function buildIndex(data: FinishingData): FinishingIndex {
  const offers = new Map(data.printers.map((p) => [p.id, new Map<string, FinishingOffer>()]));
  for (const offer of data.offers) offers.get(offer.printer)?.set(offer.term, offer);
  return { data, terms: new Map(data.terms.map((t) => [t.id, t])), offers };
}

/** 選んだ加工と、一緒に見る加工（1段だけ） */
export function searchedTerms(index: FinishingIndex, termId: string): string[] {
  return [termId, ...(index.terms.get(termId)?.includes ?? [])];
}

/** 1つの加工について、その印刷所が当てはまるか。当てはまらなければ null */
export function matchSelection(index: FinishingIndex, printer: string, selection: Selection): SelectionMatch | null {
  const own = index.offers.get(printer);
  if (!own) return null;
  const hits: Hit[] = [];
  for (const term of searchedTerms(index, selection.term)) {
    const offer = own.get(term);
    if (!offer) continue;
    const status = selection.part ? offer.parts[selection.part] : offer.status;
    if (status) hits.push({ term, status, parts: offer.parts });
  }
  if (hits.length === 0) return null;
  // 選んだ加工そのもののデータがあればその状態。なければ、含めた加工に1つでも confirmed があれば confirmed
  const exact = hits.find((h) => h.term === selection.term);
  const status = exact ? exact.status : hits.some((h) => h.status === 'confirmed') ? 'confirmed' : 'conditional';
  return { selection, status, hits };
}

/**
 * and：選んだ加工それぞれに、同じ印刷所の対応データがある（商品が違ってもよい。併用できるという意味ではない）
 * or：どれかに対応データがある
 * 並び順：当てはまった加工の数 → 個別対応ありの数 → 元の並び（印刷所名の順）
 */
export function searchPrinters(index: FinishingIndex, query: FinishingQuery, order: string[] = index.data.printers.map((p) => p.id)): PrinterResult[] {
  if (query.selections.length === 0) return [];
  const results: PrinterResult[] = [];
  for (const printer of order) {
    const matches: SelectionMatch[] = [];
    const missing: Selection[] = [];
    for (const selection of query.selections) {
      const match = matchSelection(index, printer, selection);
      if (match && (!query.confirmedOnly || match.status === 'confirmed')) matches.push(match);
      else missing.push(selection);
    }
    const ok = query.mode === 'and' ? missing.length === 0 : matches.length > 0;
    if (ok) results.push({ printer, matches, missing });
  }
  const confirmed = (r: PrinterResult) => r.matches.filter((m) => m.status === 'confirmed').length;
  return results.sort((a, b) => b.matches.length - a.matches.length || confirmed(b) - confirmed(a));
}

/** その加工で選べる部位（データにあるものだけ。定義の順） */
export function partOptions(index: FinishingIndex, termId: string): { id: string; name: string }[] {
  const used = new Set<string>();
  for (const own of index.offers.values()) {
    for (const term of searchedTerms(index, termId)) for (const part of Object.keys(own.get(term)?.parts ?? {})) used.add(part);
  }
  return index.data.parts.filter((p) => used.has(p.id));
}

/** 関連フェアを探すときの加工マスターのID。推測で広げず、選んだ加工と一緒に見る加工に決まっているものだけ */
export function relatedProcesses(index: FinishingIndex, selections: Selection[]): Set<string> {
  const ids = selections.flatMap((s) => searchedTerms(index, s.term)).map((id) => index.terms.get(id)?.process);
  return new Set(ids.filter((id) => id !== undefined));
}

// ---- 一覧の並び ----

export interface TermNode {
  term: FinishingTerm;
  level: number;
}

/** 分類ごとに、親の加工のすぐ下に種類を並べる。親が別の分類にあるものは一番上の段に置く */
export function termTree(data: FinishingData): { group: { id: string; name: string }; nodes: TermNode[] }[] {
  return data.groups
    .map((group) => {
      const terms = data.terms.filter((t) => displayGroup(t) === group.id);
      const ids = new Set(terms.map((t) => t.id));
      const nodes: TermNode[] = [];
      const add = (term: FinishingTerm, level: number) => {
        nodes.push({ term, level });
        for (const child of terms) if (child.broader === term.id) add(child, level + 1);
      };
      for (const term of terms) if (!term.broader || !ids.has(term.broader)) add(term, 0);
      return { group, nodes };
    })
    .filter((g) => g.nodes.length > 0);
}

/** 加工名で探すときに、全角・半角、大文字・小文字、ひらがな・カタカナの違いを無視する */
export function normalizeName(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/\s+/g, '');
}

// ---- URL（?finish=foil:cover,endpaper&mode=or&confirmed=1） ----

/** データにない加工・部位は条件から外し、dropped を true にする（黙って結果を広げないよう、画面で知らせる） */
export function parseFinishingQuery(params: URLSearchParams, index: FinishingIndex): { query: FinishingQuery; dropped: boolean } {
  const selections: Selection[] = [];
  let dropped = false;
  for (const value of params.getAll('finish').flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean)) {
    const [term, part] = value.split(':');
    if (!index.terms.has(term)) {
      dropped = true;
      continue;
    }
    if (selections.some((s) => s.term === term)) continue;
    const known = part !== undefined && partOptions(index, term).some((p) => p.id === part);
    if (part !== undefined && !known) dropped = true;
    selections.push(known ? { term, part } : { term });
  }
  return {
    query: { selections, mode: params.get('mode') === 'or' ? 'or' : 'and', confirmedOnly: params.get('confirmed') === '1' },
    dropped,
  };
}

export function toFinishingQueryString(query: FinishingQuery): string {
  const params = new URLSearchParams();
  if (query.selections.length > 0) params.set('finish', query.selections.map((s) => (s.part ? `${s.term}:${s.part}` : s.term)).join(','));
  if (query.mode === 'or') params.set('mode', 'or');
  if (query.confirmedOnly) params.set('confirmed', '1');
  return params.toString().replaceAll('%2C', ',').replaceAll('%3A', ':');
}
