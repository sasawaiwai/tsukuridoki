// 目的別ページの台帳・公開データ・公開判定を読む（ビルド時だけ使う）
import gateJson from '../../data/search/gate.json';
import publicJson from '../../data/search/public.json';
import purposesJson from '../../data/search/purposes.json';
import type { Condition, PublicData } from './purpose-search.ts';

export interface Purpose { slug: string; conditions: Condition[]; title: string; h1: string; description: string; answer_noun: string; card: string; card_lead: string; points: { h: string; p: string }[]; cautions: string[]; related: string[]; first_published: string | null; updates: { date: string; text: string }[] }

export const SEARCH_ROOT = '/dojin/search/';
/** 印刷所の名前と公式サイトのトップは、組み立てのたびにマスターから読んだもの（gate.json）を使う */
export const publicData = { ...publicJson, printers: gateJson.printers, stale_days: gateJson.stale_days } as unknown as PublicData;
const sampleUpdates = gateJson.updates as Record<string, Purpose['updates']>;
const all = (purposesJson.pages as unknown as Purpose[]).map((p) => ({ ...p, updates: sampleUpdates[p.slug] ?? p.updates }));
const stateOf = (slug: string) => gateJson.pages.find((p) => p.slug === slug)?.state ?? 'draft';
/** URLを作るページ。公開中に条件を欠いたもの（hold）もURLは残す */
export const purposePages = all.filter((p) => stateOf(p.slug) !== 'draft').map((p) => ({ ...p, href: `${SEARCH_ROOT}${p.slug}/`, hold: stateOf(p.slug) === 'hold', indexable: stateOf(p.slug) === 'indexed_public' }));
/** ほかのページからリンクしてよいもの（検索エンジンの対象から外したページへは案内しない） */
export const linkedPages = purposePages.filter((p) => !p.hold);
/** サイト内の既存ページから入口へ案内するか。公開中のページがあるときだけ（架空の見本では出さない） */
export const showSearchGuide = linkedPages.length > 0 && !publicData.sample;
