// 目的別印刷所検索の判定（参照実装 v1.1）。1つの値が条件を満たすかを「yes / no / unknown」で返し、分からないものを no にしない
// 検索に使うのは review.state が accepted で、期限内・受付中の値だけ。日付は日本時間の「今日」を必ず引数で受け取る

const DAY = 86400000;
/** 日本時間の今日（YYYY-MM-DD） */
export const jstToday = (now = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(now);
export const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / DAY;
const dayBefore = (date) => new Date(Date.parse(date) - DAY).toISOString().slice(0, 10);

/** 範囲・一覧の値に、条件を満たす値が1つでもあるか */
export function hasAtLeast(value, n) {
  if (value.kind === 'list') return value.values.some((v) => v >= n) ? 'yes' : 'no';
  const step = value.multiple_of ?? 1;
  const from = Math.ceil(Math.max(n, value.min ?? 0) / step) * step;
  if (value.max_state === 'unbounded') return 'yes';
  if (value.max_state === 'stated') return from <= value.max ? 'yes' : 'no';
  // 上限の記載なし：最小がn以上なら少なくともその1点は作れる。それ以外は分からない
  return value.min !== null && value.min >= n ? 'yes' : 'unknown';
}

/** ちょうど n を作れるか */
export function hasExact(value, n) {
  if (value.kind === 'list') return value.values.includes(n) ? 'yes' : 'no';
  if (value.multiple_of && n % value.multiple_of !== 0) return 'no';
  if (value.min !== null && n < value.min) return 'no';
  if (value.max !== null && n > value.max) return 'no';
  if (value.min_state === 'not_stated' && value.min === null) return n === value.max ? 'yes' : 'unknown';
  if (value.max_state === 'not_stated') return n === value.min ? 'yes' : 'unknown';
  return 'yes';
}

const within = (bound, n) => {
  if (bound.min === null && bound.max === null) return 'unknown';
  if ((bound.min !== null && n < bound.min) || (bound.max !== null && n > bound.max)) return 'no';
  return bound.min === null || bound.max === null ? 'unknown' : 'yes';
};
const both = (a, b) => (a === 'no' || b === 'no' ? 'no' : a === 'yes' && b === 'yes' ? 'yes' : 'unknown');

/** 条件の種類ごとの、見る属性・満たすべき数え方・判定 */
const CONDITIONS = {
  pages_at_least: { attribute: 'page_count', basis: 'body', test: (v, q) => hasAtLeast(v, q.n) },
  pages_exact: { attribute: 'page_count', basis: 'body', test: (v, q) => hasExact(v, q.n) },
  copies_exact: { attribute: 'copies', basis: 'regular', test: (v, q) => hasExact(v, q.n) },
  format: { attribute: 'format_standard', basis: 'finished', test: (v, q) => (v.ids.length === 0 ? 'unknown' : v.ids.includes(q.id) ? 'yes' : 'no') },
  size: {
    attribute: 'finished_size_mm',
    basis: 'finished',
    test: (v, q) => {
      const direct = both(within(v.width, q.width), within(v.height, q.height));
      if (direct === 'yes' || v.rotatable !== true) return direct;
      const turned = both(within(v.width, q.height), within(v.height, q.width));
      return turned === 'yes' ? 'yes' : direct === 'unknown' || turned === 'unknown' ? 'unknown' : 'no';
    },
  },
  custom_trim: { attribute: 'custom_trim', basis: 'not_applicable', test: () => 'yes' },
  binding: {
    attribute: 'binding_method',
    basis: 'not_applicable',
    test: (v, q) => {
      const check = (want, have) => (!want ? 'yes' : have === want ? 'yes' : have === 'not_stated' ? 'unknown' : 'no');
      return both(check(q.structure, v.structure), check(q.fastening, v.fastening));
    },
  },
};

/** 結果の枠。match＝条件どおり／match_conditional＝条件付き／other_basis＝数え方が違う（総ページ・見本など）／basis_unknown＝数え方が不明 */
const RANK = ['match', 'match_conditional', 'other_basis', 'basis_unknown', 'unknown', 'no'];

/** 適用期間の中か */
export const isLive = (item, today) => !(item.valid_from && item.valid_from > today) && !(item.valid_until && item.valid_until < today);

/** 鎖（置き換え・再確認）を元へたどる。輪になっていたら、そこで止める */
export function ancestors(rows, id, key, link) {
  const byId = new Map(rows.map((r) => [r[key], r]));
  const found = new Set();
  for (let next = byId.get(id)?.[link]; next && !found.has(next); next = byId.get(next)?.[link]) found.add(next);
  return found;
}

/**
 * 検収済み（accepted）の行だけで置き換えを片づけ、仕様ごとの行にする。
 * - 検収前・食い違い・却下の新しい行は、検収済みの古い行を隠さない
 * - 隠すのは、同じ属性で、新しい行が当てはまる仕様（variant）の分だけ
 * - 新しい行が先の日付から始まるなら、古い行はその前日まで使う。新しい行が期限切れになっても、古い行は戻さない
 */
export function settle(specs) {
  const accepted = specs.filter((s) => s.review.state === 'accepted');
  const older = new Map(accepted.map((s) => [s.spec_id, ancestors(specs, s.spec_id, 'spec_id', 'supersedes')]));
  return accepted.flatMap((s) => s.variant_ids.flatMap((variant_id) => {
    let until = s.valid_until;
    for (const n of accepted) {
      if (!older.get(n.spec_id).has(s.spec_id) || n.attribute !== s.attribute || !n.variant_ids.includes(variant_id)) continue;
      if (!n.valid_from) return [];
      const end = dayBefore(n.valid_from);
      if (until === null || end < until) until = end;
    }
    return [{ variant_id, spec: { ...s, valid_until: until } }];
  }));
}

/**
 * 値を支える根拠の今の状態。同じ根拠を取り直した記録が並んでいれば新しいほうだけを使い、
 * いちばん新しい取り直しが失敗していたら、前に取れていても ok にしない
 */
export function standing(evidence, ids) {
  const byId = new Map(evidence.map((e) => [e.evidence_id, e]));
  const before = new Map(evidence.map((e) => [e.evidence_id, ancestors(evidence, e.evidence_id, 'evidence_id', 'recheck_of')]));
  const day = (e) => e.checked_at.slice(0, 10);
  return ids.filter((id) => !ids.some((other) => other !== id && before.get(other)?.has(id))).map((id) => {
    const own = byId.get(id);
    const later = evidence.filter((e) => e.evidence_id !== id && before.get(e.evidence_id).has(id));
    const newest = later.reduce((a, b) => (day(b) >= day(a) ? b : a), own);
    return { title: own.page_title, checked: day(own), ok: own.retrieval === 'ok' && newest.retrieval === 'ok' };
  });
}

/** 根拠がすべて取得済みで、確認日が今日からさかのぼって staleDays 日以内か。先の日付は使わない */
export const isFresh = (evidence, today, staleDays) => evidence.length > 0 && evidence.every((e) => e.ok && daysBetween(e.checked, today) >= 0 && daysBetween(e.checked, today) <= staleDays);

function classify(spec, condition) {
  const rule = CONDITIONS[condition.type];
  const answer = rule.test(spec.value, condition);
  if (spec.status === 'not_supported') return answer === 'yes' ? 'no' : 'unknown';
  if (answer !== 'yes') return answer;
  if (spec.basis === 'unknown') return 'basis_unknown';
  if (spec.basis !== rule.basis) return 'other_basis';
  return spec.status === 'conditional' ? 'match_conditional' : 'match';
}

/** 1つの仕様（variant）について、1つの条件の判定。根拠にした spec も返す */
export function judge(specs, condition) {
  const rule = CONDITIONS[condition.type];
  const judged = specs.filter((s) => s.attribute === rule.attribute).map((spec) => ({ spec, result: classify(spec, condition) }));
  if (judged.length === 0) return { condition, result: 'unknown', spec: null };
  // 「不可」と明記された値が条件に当てはまるなら、ほかの行より優先する
  const denied = judged.find((j) => j.spec.status === 'not_supported' && j.result === 'no');
  const best = denied ?? judged.sort((a, b) => RANK.indexOf(a.result) - RANK.indexOf(b.result))[0];
  return { condition, ...best };
}

/** 検索に使える値だけを、仕様ごとにまとめる */
export function buildIndex(data, today) {
  if (!today) throw new Error('今日の日付（日本時間）を渡してください');
  const products = new Map(data.products.map((p) => [p.product_id, p]));
  const rows = settle(data.specs).filter(({ spec }) => spec.status !== 'unconfirmed' && spec.value && isLive(spec, today));
  return data.variants
    .map((variant) => ({ variant, product: products.get(variant.product_id), specs: rows.filter((r) => r.variant_id === variant.variant_id).map((r) => r.spec) }))
    .filter(({ product }) => product.availability === 'active' && isLive(product, today));
}

/**
 * 条件は全部「かつ」。results＝条件をすべて同じ仕様で満たすもの。
 * 条件が2つ以上のときは、公式に同時に注文できると分かる仕様（combination: explicit）だけを results に入れる。
 * separate＝同じ印刷所が条件をそれぞれ満たすが、同時にできるとは確かめられていないもの（「対応」とは表示しない）
 */
export function search(index, conditions) {
  const found = ['match', 'match_conditional', 'other_basis', 'basis_unknown'];
  const results = [];
  const byPrinter = new Map();
  for (const { variant, product, specs } of index) {
    const judged = conditions.map((c) => judge(specs, c));
    const all = judged.every((j) => found.includes(j.result));
    if (all && (conditions.length === 1 || variant.combination.state === 'explicit')) {
      const tier = judged.map((j) => j.result).sort((a, b) => RANK.indexOf(b) - RANK.indexOf(a))[0];
      results.push({ printer_id: product.printer_id, product_id: product.product_id, variant_id: variant.variant_id, tier, judged });
    }
    const got = byPrinter.get(product.printer_id) ?? conditions.map(() => false);
    judged.forEach((j, i) => { if (found.includes(j.result)) got[i] = true; });
    byPrinter.set(product.printer_id, got);
  }
  const hit = new Set(results.map((r) => r.printer_id));
  const separate = conditions.length > 1 ? [...byPrinter].filter(([id, got]) => !hit.has(id) && got.every(Boolean)).map(([id]) => id) : [];
  results.sort((a, b) => RANK.indexOf(a.tier) - RANK.indexOf(b.tier));
  return { results, separate };
}
