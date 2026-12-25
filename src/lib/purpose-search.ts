// 目的別検索の表示。ビルド時の静的ページと、ブラウザの中の検索の両方から同じ関数を使い、文言と枠分けをそろえる
import { hasExact, isFresh, isLive, judge, search } from './purpose-match.mjs';

export type Condition =
  | { type: 'pages_at_least' | 'pages_exact' | 'copies_exact'; n: number }
  | { type: 'format'; id: string }
  | { type: 'size'; width: number; height: number }
  | { type: 'custom_trim' }
  | { type: 'binding'; structure?: string; fastening?: string };
export type Tier = 'match' | 'match_conditional' | 'other_basis' | 'basis_unknown';
/** 根拠。ok＝取得できていて、いちばん新しい取り直しも成功している */
export interface Evidence { title: string | null; checked: string; ok: boolean }
interface Period { valid_from: string | null; valid_until: string | null }
export interface Spec extends Period { attribute: string; basis: string; value: any; status: string; conditions: string[]; evidence: Evidence[] }
export interface Row { product: Period & { product_id: string; printer_id: string; label: string; general: boolean }; variant: { variant_id: string; label: string; conditions: string[]; combination: { state: string; evidence: Evidence[] } }; specs: Spec[] }
/** group：auto＝自動で見に行ける／human＝人が公式サイトを見て確かめる */
export interface Printer { id: string; name: string; url: string | null; group: 'auto' | 'human' }
export interface PublicData { sample: boolean; data_version: string; as_of: string; index: Row[]; survey: Record<string, Record<string, string>>; printers: Printer[]; stale_days: number }
interface Judged { condition: Condition; result: string; spec: Spec | null }
interface Hit { row: Row; tier: Tier; judged: Judged[] }
export interface Outcome { groups: { tier: Tier; printers: { id: string; name: string; hits: Hit[] }[] }[]; separate: string[]; stale: string[]; short: string[]; unknown: string[]; sure: number; conditional: number }

export const FORMATS: Record<string, string> = { A4: 'A4', B5: 'B5', A5: 'A5', B6: 'B6', A6: 'A6', bunko: '文庫', shinsho: '新書', square: '正方形' };
export const STRUCTURES: Record<string, string> = { hardcover: '上製本（ハードカバー）', softcover: '並製本（ソフトカバー）' };
export const FASTENINGS: Record<string, string> = { perfect: '無線綴じ', perfect_pur: 'PUR無線綴じ', saddle: '中綴じ', machine_sewn: 'ミシン綴じ', thread_sewn: '糸かがり綴じ', codex: 'コデックス装', ring: 'リング製本', japanese: '和綴じ', accordion: '折り本', full_flat: 'フルフラット（貼り合わせ）' };
const TIERS: Tier[] = ['match', 'match_conditional', 'other_basis', 'basis_unknown'];
export const TIER_TEXT: Record<Tier, { title: string; lead: string; mark: string }> = {
  match: { title: '条件に合う', lead: '公式サイトで、条件どおりに作れると確認できた商品です。', mark: '●' },
  match_conditional: { title: '条件付きで合う', lead: '作れますが、見積もりや入稿の方法などの条件があります。', mark: '▲' },
  other_basis: { title: '数え方・用途がちがう', lead: '数字は届いていますが、表紙込みの数や、見本だけの冊数です。', mark: '△' },
  basis_unknown: { title: '数え方の記載がない', lead: '表紙を含む数か、通常の注文か見本かなど、数え方の記載が公式サイトにありません。', mark: '？' },
};

export const esc = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const jpDate = (d: string) => { const [y, m, day] = d.split('-').map(Number); return `${y}年${m}月${day}日`; };

function range(v: any, unit: string): string {
  if (v.kind === 'list') return `${v.values.join('・')}${unit}`;
  const text = v.min !== null && v.max !== null ? (v.min === v.max ? `${v.min}${unit}` : `${v.min}〜${v.max}${unit}`) : v.max !== null ? `${v.max}${unit}まで` : `${v.min}${unit}から${v.max_state === 'unbounded' ? '（上限なし）' : '（上限の記載なし）'}`;
  return v.multiple_of ? `${text}（${v.multiple_of}${unit}単位）` : text;
}
const bound = (b: any) => (b.min !== null && b.max !== null ? `${b.min}〜${b.max}` : b.max !== null ? `〜${b.max}` : `${b.min}〜`);

/** 値を、数え方つきの短い文にする */
export function specText(s: Spec): string {
  const v = s.value;
  switch (s.attribute) {
    case 'page_count': return `${{ body: '本文 ', total: '表紙込み ' }[s.basis] ?? ''}${range(v, 'ページ')}${s.basis === 'unknown' ? '（表紙を含むかの記載なし）' : ''}`;
    case 'copies': return `${s.basis === 'sample' ? '見本 ' : ''}${range(v, '冊')}${s.basis === 'unknown' ? '（通常の注文か見本かの記載なし）' : ''}`;
    case 'thickness_mm': return `${{ body: '本文 ', book: '表紙込み ' }[s.basis] ?? ''}${range(v, 'mm')}`;
    case 'format_standard': return v.ids.map((id: string) => FORMATS[id]).join('・');
    case 'finished_size_mm': return `幅${bound(v.width)}×高さ${bound(v.height)}mm`;
    case 'custom_trim': return s.status === 'not_supported' ? '変形の裁断はできない' : '変形の裁断ができる';
    case 'binding_method': return [STRUCTURES[v.structure], FASTENINGS[v.fastening]].filter(Boolean).join('・');
    default: return '';
  }
}

export function conditionText(c: Condition): string {
  switch (c.type) {
    case 'pages_at_least': return `本文${c.n}ページ以上`;
    case 'pages_exact': return `本文${c.n}ページ`;
    case 'copies_exact': return `${c.n}冊で作る`;
    case 'format': return `判型 ${FORMATS[c.id]}`;
    case 'size': return `仕上がり 幅${c.width}×高さ${c.height}mm`;
    case 'custom_trim': return '変形サイズに裁断';
    case 'binding': return [c.structure && STRUCTURES[c.structure], c.fastening && FASTENINGS[c.fastening]].filter(Boolean).join('・');
  }
}

/** 条件に当てはめて、印刷所ごとにまとめる。1社が複数の枠に入るときは、いちばん確かな枠にまとめる */
export function lookUp(data: PublicData, conditions: Condition[], today: string): Outcome {
  const fresh = (e: Evidence[]) => isFresh(e, today, data.stale_days);
  // 人が公式サイトを見て確かめる印刷所は「未確認」と表示する決まり。値が混ざっても使わない
  const auto = new Set(data.printers.filter((p) => p.group === 'auto').map((p) => p.id));
  const valid = data.index.filter((r) => auto.has(r.product.printer_id) && isLive(r.product, today)).map((r) => ({ ...r, specs: r.specs.filter((s) => isLive(s, today)) }));
  // 根拠が古い・取り直せていない値は使わない。組み合わせの根拠がそうなったときは、同時に注文できるとは言わない
  const index = valid.map((r) => ({ ...r, variant: { ...r.variant, combination: { ...r.variant.combination, state: fresh(r.variant.combination.evidence) ? r.variant.combination.state : 'not_stated' } }, specs: r.specs.filter((s) => fresh(s.evidence)) }));
  const { results, separate } = search(index, conditions) as { results: any[]; separate: string[] };
  const rows = new Map(index.map((r) => [r.variant.variant_id, r]));
  const byPrinter = new Map<string, Hit[]>();
  for (const r of results) byPrinter.set(r.printer_id, [...(byPrinter.get(r.printer_id) ?? []), { row: rows.get(r.variant_id)!, tier: r.tier, judged: r.judged }]);
  const groups = TIERS.map((tier) => ({ tier, printers: data.printers.filter((p) => byPrinter.get(p.id)?.[0].tier === tier).map((p) => ({ id: p.id, name: p.name, hits: byPrinter.get(p.id)! })) })).filter((g) => g.printers.length > 0);
  // 根拠が古い・取り直せていない値を戻せば条件に合う印刷所は「再確認待ち」。社数には数えない
  const older = new Set((search(valid, conditions).results as any[]).map((r) => r.printer_id));
  const stale = data.printers.filter((p) => older.has(p.id) && !byPrinter.has(p.id) && !separate.includes(p.id));
  const short: string[] = [];
  const unknown: string[] = [];
  for (const p of data.printers) {
    if (byPrinter.has(p.id) || separate.includes(p.id) || stale.includes(p)) continue;
    const own = index.filter((r) => r.product.printer_id === p.id);
    // 項目を調べ切っていて、載っている商品がすべて届かないときだけ「届かない」。それ以外は「まだ確認できていない」
    const reached = conditions.some((c) => {
      const all = own.map((r) => judge(r.specs, c)).filter((j: any) => j.spec);
      return all.length > 0 && all.every((j: any) => j.result === 'no') && data.survey[p.id]?.[all[0].spec.attribute] === 'done';
    });
    (reached ? short : unknown).push(p.name);
  }
  const size = (tier: Tier) => groups.find((g) => g.tier === tier)?.printers.length ?? 0;
  return { groups, separate: data.printers.filter((p) => separate.includes(p.id)).map((p) => p.name), stale: stale.map((p) => p.name), short, unknown, sure: size('match'), conditional: size('match_conditional') };
}

/** その商品だけの注意。数え方の違い・下限が条件より上・同時注文の記載 */
function notes(hit: Hit): string[] {
  return hit.judged.flatMap(({ condition, result, spec }) => {
    const out: string[] = [];
    if (!spec) return out;
    if (result === 'other_basis' && spec.basis === 'total') out.push('表紙を含めた数です。本文だけのページ数は、これより少なくなります。');
    if (result === 'other_basis' && spec.basis === 'sample') out.push('見本としての冊数です。通常の注文の冊数ではありません。');
    if (condition.type === 'pages_at_least' && spec.basis === 'body' && hasExact(spec.value, condition.n) === 'no') out.push(`ちょうど${condition.n}ページでは作れません。`);
    return out;
  }).concat(hit.row.variant.combination.state !== 'explicit' && new Set(hit.row.specs.map((s) => s.attribute)).size > 1 ? ['ページ数や冊数などの組み合わせを同時に選べるかは、公式サイトで確かめてください。'] : []);
}

const ROWS: [string, string][] = [['page_count', 'ページ数'], ['copies', '冊数'], ['format_standard', '判型'], ['finished_size_mm', '寸法'], ['custom_trim', '変形'], ['binding_method', '製本'], ['thickness_mm', '厚さ']];

function hitHtml(hit: Hit): string {
  const matched = new Set(hit.judged.map((j) => j.spec));
  const cells = ROWS.flatMap(([attribute, label]) => {
    const specs = hit.row.specs.filter((s) => s.attribute === attribute);
    if (specs.length === 0) return [];
    // 条件に使った値を先に出す
    const lines = specs.sort((a, b) => Number(matched.has(b)) - Number(matched.has(a))).map((s) => `<span${matched.has(s) ? ' class="ps-hit"' : ''}>${esc(specText(s))}${s.status === 'conditional' && !matched.has(s) ? '（条件あり）' : ''}</span>`);
    return [`<div${specs.some((s) => matched.has(s)) ? ' class="ps-key"' : ''}><dt>${label}</dt><dd>${lines.join('')}</dd></div>`];
  });
  const conditions = [...new Set([...hit.row.variant.conditions, ...hit.judged.flatMap((j) => j.spec?.conditions ?? [])])];
  // 条件に使った値の根拠。2つ以上の条件なら、同時に注文できる根拠も足す。同じページの同じ日の確認は1つにまとめる
  const used = [...hit.judged.flatMap((j) => j.spec?.evidence ?? []), ...(hit.judged.length > 1 ? hit.row.variant.combination.evidence : [])];
  const titles = [...new Set(used.map((e) => e.title ?? 'ページ名なし'))];
  return `<div class="ps-row">
<p class="ps-row__name"><strong>${esc(hit.row.product.label)}</strong><span>${esc(hit.row.variant.label)}</span></p>
<dl>${cells.join('')}</dl>
${conditions.length ? `<p class="ps-row__cond"><strong>条件：</strong>${conditions.map(esc).join('／')}</p>` : ''}
${notes(hit).map((n) => `<p class="ps-row__note">※${esc(n)}</p>`).join('')}
<p class="ps-row__evi">根拠：公式サイトの「${titles.map(esc).join('」「')}」（${jpDate(used.map((e) => e.checked).sort()[0])}に確認）</p>
</div>`;
}

export function printerHtml(data: PublicData, printer: { id: string; name: string; hits: Hit[] }, tier: Tier, level = 3): string {
  const url = data.printers.find((p) => p.id === printer.id)!.url;
  const official = url ? `<a href="${esc(url)}" target="_blank" rel="noopener">公式サイト（トップ）へ</a>` : '<span class="ps-off">公式サイト（架空のためリンクなし）</span>';
  return `<li class="ps-card"><div class="ps-card__head"><h${level}>${esc(printer.name)}</h${level}><span class="ps-status ps-status--${tier}">${TIER_TEXT[tier].mark} ${TIER_TEXT[tier].title}</span></div>
<div class="ps-card__body">${printer.hits.map((h) => hitHtml(h)).join('')}<p class="ps-card__links">${official}${url ? `<a href="/dojin/printer/${esc(printer.id)}/">この印刷所のフェアを見る</a>` : ''}</p></div></li>`;
}

export const groupHtml = (data: PublicData, g: Outcome['groups'][number]) =>
  `<section class="ps-group"><h2 class="ps-group__title">${TIER_TEXT[g.tier].title}<span>${g.printers.length}社</span></h2><p class="ps-group__lead">${TIER_TEXT[g.tier].lead}</p><ul class="ps-list">${g.printers.map((p) => printerHtml(data, p, g.tier)).join('')}</ul></section>`;

/** 結果に入らなかった印刷所。未確認を「非対応」と読ませない */
export function restHtml(out: Outcome, conditions: Condition[], printers: Printer[]): string {
  const names = (list: string[]) => `<p>${list.map(esc).join('、')}</p>`;
  const parts = [];
  // 自動で見に行かない印刷所は、調べ残しと区別して書く
  const human = out.unknown.filter((n) => printers.some((p) => p.name === n && p.group === 'human'));
  if (out.separate.length) parts.push(`<div class="ps-separate"><h2>それぞれの条件は満たすが、同時にできるかは未確認（${out.separate.length}社）</h2><p>条件ごとに別の商品だったり、同時に注文できるかの記載がなかったりする印刷所です。「条件に合う」には数えていません。</p>${names(out.separate)}</div>`);
  parts.push(`<div class="ps-rest"><h2>ここに出ていない印刷所</h2>
${out.stale.length ? `<details><summary>再確認待ちの印刷所（${out.stale.length}社）</summary><p>以前の確認では条件に合っていましたが、確認から日がたったか、公式サイトを見直せていないため、社数に数えていません。</p>${names(out.stale)}</details>` : ''}
<details><summary>まだ確認できていない印刷所（${out.unknown.length}社）</summary><p>調べていないか、公式サイトで記載を見つけられなかった印刷所です。「作れない」という意味ではありません。</p>${out.unknown.length > human.length ? names(out.unknown.filter((n) => !human.includes(n))) : ''}${human.length ? `<p>次の${human.length}社は、人が公式サイトを見て確かめる印刷所です。確認が済むまで「未確認」としています。</p>${names(human)}` : ''}</details>
${out.short.length ? `<details><summary>公式サイトの記載では、条件に届かない印刷所（${out.short.length}社）</summary><p>公開されている商品の範囲が「${esc(conditions.map(conditionText).join('」「'))}」に届かない印刷所です。個別の相談で作れる場合もあります。</p>${names(out.short)}</details>` : ''}
<p class="ps-rest__total">対象は、ツクリドキ！に載せている${printers.length}社です。${esc(breakdown(out))}</p></div>`);
  return parts.join('');
}

export const countText = (out: Outcome) => `条件に合う ${out.sure}社${out.conditional ? `＋条件付き ${out.conditional}社` : ''}`;

/** 対象の全社が、どこに入ったか。合計は対象の社数と同じになる */
export function breakdown(out: Outcome): string {
  const size = (tier: Tier) => out.groups.find((g) => g.tier === tier)?.printers.length ?? 0;
  const rows: [string, number][] = [...TIERS.map((t): [string, number] => [TIER_TEXT[t].title, size(t)]), ['同時にできるかは未確認', out.separate.length], ['再確認待ち', out.stale.length], ['条件に届かない', out.short.length], ['未確認', out.unknown.length]];
  return `内訳：${rows.filter(([, n]) => n > 0).map(([name, n]) => `${name} ${n}社`).join('、')}`;
}
