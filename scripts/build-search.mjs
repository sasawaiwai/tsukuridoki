// 目的別検索：公開データ（public.json）を、今日の日付（日本時間）と印刷所マスターで判定し直し、gate.json を作る。収録データの正本は読まない
// 使い方：node scripts/build-search.mjs [--import [--accept-drop]] [--sample]
//   なし　　　毎日の組み立て。急な変化は知らせるだけで止めない（フェアの更新まで止めないため）
//   --import　公開データを入れ替えるとき。公開中のページの急な減少・消失で止める（内容を確かめたら --accept-drop）
//   --sample　架空の見本データを通す（付けないと失敗させ、公開用の組み立てを止める）
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jstToday } from '../src/lib/purpose-match.mjs';
import { lookUp } from '../src/lib/purpose-search.ts';
import { publicErrors } from './public-shape.mjs';

const ATTRIBUTE = { pages_at_least: 'page_count', pages_exact: 'page_count', copies_exact: 'copies', format: 'format_standard', size: 'finished_size_mm', custom_trim: 'custom_trim', binding: 'binding_method' };
/** data/search に置いてよいファイル。正本や下書きが紛れ込んだら止める */
const ALLOWED_FILES = ['public.json', 'gate.json', 'purposes.json'];

/** 調査率。分母は自動で見に行ける印刷所だけ。1社1回だけ数え、途中・検収前・人の確認待ちは調べ終えたことにしない */
export function coverage(survey, printers, attribute) {
  const target = new Set(printers.filter((p) => p.group === 'auto').map((p) => p.id));
  const done = [...target].filter((id) => ['done', 'no_listing'].includes(survey[id]?.[attribute])).length;
  return { attribute, done, target: target.size };
}

/**
 * 公開の判定。公開してよいかと、検索エンジンに出してよいかを分ける
 *   draft　　　　　条件を欠く・未公開。URLを作らない
 *   preview_public　公開の条件は満たすが、調査が基準の割合に届かない。サイト内から案内し、noindex・サイトマップ外
 *   indexed_public　調査の割合も満たす。検索エンジンの対象
 *   hold　　　　　　公開したあとに条件を欠いた。URLだけ残し、noindex・サイトマップ外・案内なし
 * 2つの基準の数字は purposes.json の gate（min_printers・index_researched_percent）だけで決まる。
 * 今の基準は1社から・調査の割合の条件なし（公開したら最初から検索エンジンの対象）。このとき preview_public にはならない
 */
export const PUBLIC_STATES = ['preview_public', 'indexed_public'];
export function gate(purposes, pub, printers, today) {
  const { min_printers, index_researched_percent, stale_days } = purposes.gate;
  return purposes.pages.map((page) => {
    const problems = [];
    const out = lookUp({ ...pub, printers, stale_days }, page.conditions, today);
    const all = out.sure + out.conditional;
    const surveys = [...new Set(page.conditions.map((c) => ATTRIBUTE[c.type]))].map((a) => coverage(pub.survey, printers, a));
    const waiting = surveys.map((s) => ({ ...s, need: Math.ceil((s.target * index_researched_percent) / 100) })).filter((s) => s.done < s.need).map((s) => `${s.attribute} を調べ終えたのが${s.target}社中${s.done}社（${s.need}社から検索エンジンに出せる）`);
    for (const key of ['title', 'h1', 'description']) {
      if (!page[key]) problems.push(`${key} が空`);
      if (purposes.pages.some((p) => p !== page && p[key] === page[key])) problems.push(`${key} がほかの目的ページと同じ`);
    }
    if (page.points.length < 2) problems.push('選び方の説明が2つ未満');
    if (page.cautions.length < 1) problems.push('注意点がない');
    if (page.related.length < 1) problems.push('関連ページがない');
    const { by, at } = page.approved ?? {};
    if (!by?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(at ?? '') || at > today) problems.push('公開の承認（承認した人と日付）がない');
    if (all < min_printers) problems.push(`確認できた印刷所が${all}社（${min_printers}社以上が必要）`);
    const state = problems.length > 0 ? (page.first_published ? 'hold' : 'draft') : waiting.length > 0 ? 'preview_public' : 'indexed_public';
    const human = printers.filter((p) => p.group === 'human').map((p) => p.name);
    return {
      slug: page.slug, path: `/dojin/search/${page.slug}/`, state, sitemap: state === 'indexed_public' && !pub.sample,
      counts: { match: out.sure, conditional: out.conditional, all, unknown: out.unknown.length, unknown_human: out.unknown.filter((n) => human.includes(n)).length, stale: out.stale.length, total: printers.length },
      surveys, problems, waiting,
    };
  });
}

/** 公開中のページが急に減ったり空になったりしたら知らせる */
export function regressions(before, after) {
  const now = new Map(after.map((p) => [p.slug, p]));
  return before.filter((p) => PUBLIC_STATES.includes(p.state)).flatMap((p) => {
    const next = now.get(p.slug);
    if (!next) return [`${p.slug}：公開中のページが台帳から消えている`];
    if (!PUBLIC_STATES.includes(next.state)) return [`${p.slug}：公開の条件を欠いた（${next.problems.join('、')}）`];
    if (p.state === 'indexed_public' && next.state === 'preview_public') return [`${p.slug}：検索エンジンの対象から外れた（${next.waiting.join('、')}）`];
    if (next.counts.all < p.counts.all * 0.7) return [`${p.slug}：確認できた印刷所が${p.counts.all}社から${next.counts.all}社に減った`];
    return [];
  });
}

/** 対象の印刷所。名前・公式サイトのトップ・自動で見に行けるかは、毎回マスターから読む（社数の変化が分母にもそのまま反映される） */
export function loadPrinters(root, sample = null) {
  const parse = (text) => createRequire(join(resolve(root), 'package.json'))('yaml').parse(text);
  const rows = sample
    ? Object.entries(sample.printers).map(([printer_id, p]) => ({ printer_id, official_url: null, ...p }))
    : readdirSync(join(root, 'data/printers')).filter((f) => f.endsWith('.yaml')).map((f) => parse(readFileSync(join(root, 'data/printers', f), 'utf8')));
  return rows.map((p) => ({ id: p.printer_id, name: p.name, url: p.official_url, group: p.crawl_policy === 'allowed' ? 'auto' : 'human' })).sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const has = (flag) => process.argv.includes(flag);
  const path = (name) => join(root, 'data/search', name);
  const read = (name) => JSON.parse(readFileSync(path(name), 'utf8'));
  const fail = (m) => { console.error(`❌ ${m}`); process.exit(1); };

  const extra = readdirSync(join(root, 'data/search')).filter((f) => !ALLOWED_FILES.includes(f) && !(has('--sample') && f === 'sample.json'));
  if (extra.length) fail(`data/search に置いてはいけないファイルがあります：${extra.join('、')}`);
  const pub = read('public.json');
  const wrong = publicErrors(pub);
  if (wrong.length) fail(`公開データの検査に不合格：\n${wrong.slice(0, 20).join('\n')}`);
  if (pub.sample && !has('--sample')) fail('架空の見本データです。公開用の組み立てには使えません');
  if (!pub.sample && has('--sample')) fail('見本データではないのに --sample が付いています');

  const purposes = read('purposes.json');
  const sample = has('--sample') ? read('sample.json') : null;
  // 見本のための仮の承認は sample.json だけに置く。台帳（purposes.json）の承認には混ぜない
  if (sample) for (const page of purposes.pages) Object.assign(page, sample.pages[page.slug] ?? {});
  const printers = loadPrinters(root, sample);
  const known = new Set(printers.map((p) => p.id));
  for (const id of new Set(pub.index.map((r) => r.product.printer_id))) if (!known.has(id)) console.warn(`⚠️ 印刷所マスターにないため表示しません：${id}`);

  const today = jstToday();
  const pages = gate(purposes, pub, printers, today);
  let before = [];
  try { before = read('gate.json').pages; } catch { /* 初回は比べる相手がない */ }
  const drops = regressions(before, pages);
  if (drops.length && has('--import') && !has('--accept-drop')) fail(`公開中のページの急な変化。内容を確かめてから --accept-drop を付ける：\n${drops.join('\n')}`);
  for (const d of drops) console.warn(`⚠️ 急な変化：${d}`);
  writeFileSync(path('gate.json'), JSON.stringify({ data_version: pub.data_version, checked_on: today, stale_days: purposes.gate.stale_days, printers, updates: sample ? Object.fromEntries(Object.entries(sample.pages).map(([k, v]) => [k, v.updates])) : {}, pages }, null, 2) + '\n');
  for (const p of pages) console.log(`${{ indexed_public: '✅ 公開・検索エンジンの対象', preview_public: '✅ 先行公開（noindex）', hold: '⚠️ 公開中だが条件を欠く', draft: '📝 草稿のまま' }[p.state]} ${p.path}（${p.counts.match}社＋条件付き${p.counts.conditional}社）${[...p.problems, ...(p.state === 'preview_public' ? p.waiting : [])].map((x) => `\n   - ${x}`).join('')}`);
}
