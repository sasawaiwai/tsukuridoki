// 公開してよい項目の一覧と、公開データの検査。ここにない項目・URL・連絡先・手元の場所が1つでも入っていたら止める
const text = (max) => (v) => typeof v === 'string' && v.length <= max;
const oneOf = (...list) => (v) => list.includes(v);
const date = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const nullable = (rule) => (v) => v === null || check(rule, v, '', []).length === 0;
const number = (v) => typeof v === 'number';
const bool = (v) => typeof v === 'boolean';
const id = (v) => typeof v === 'string' && /^[a-z0-9]+([_-][a-z0-9]+)*$/.test(v);
const list = (rule) => ({ list: rule });
const map = (rule) => ({ map: rule });

const limit = oneOf('stated', 'not_stated', 'unbounded');
const bound = { min: nullable(number), max: nullable(number) };
const VALUES = {
  range: { kind: text(10), min: nullable(number), max: nullable(number), min_state: limit, max_state: limit, multiple_of: nullable(number) },
  list: { kind: text(10), values: list(number) },
  ids: { kind: text(10), ids: list((v) => typeof v === 'string' && /^[A-Za-z0-9_]+$/.test(v)) },
  size: { kind: text(10), width: bound, height: bound, rotatable: nullable(bool) },
  flag: { kind: text(10), value: bool },
  binding: { kind: text(10), structure: text(30), fastening: text(30) },
};
const evidence = { title: nullable(text(200)), checked: date, ok: bool };
const SHAPE = {
  sample: bool, schema_version: text(20), data_version: text(60), source_sha256: text(64), as_of: date,
  index: list({
    product: { product_id: id, printer_id: id, label: text(120), general: bool, valid_from: nullable(date), valid_until: nullable(date) },
    variant: { variant_id: id, label: text(120), conditions: list(text(200)), combination: { state: oneOf('explicit', 'not_stated'), evidence: list(evidence) } },
    specs: list({ attribute: id, basis: id, value: { by: 'kind', of: VALUES }, status: oneOf('confirmed', 'conditional', 'not_supported'), conditions: list(text(200)), evidence: list(evidence), valid_from: nullable(date), valid_until: nullable(date) }),
  }),
  // done＝調べ終えて全部検収済み／no_listing＝調べ終えて記載なし／human＝人の確認待ち／open＝それ以外（途中・未調査・検収前）
  survey: map(map(oneOf('done', 'no_listing', 'human', 'open'))),
};
const BANNED = [[/[a-z][a-z0-9+.-]*:\/\//i, 'URL'], [/\bwww\./i, 'URL'], [/[\w.+-]+@[\w-]+\.\w/, 'メールアドレス'], [/\/(Users|Volumes|home)\//, '手元の場所']];

function check(rule, value, at, errors) {
  if (typeof value === 'string') for (const [pattern, name] of BANNED) if (pattern.test(value)) errors.push(`${at}：${name}が入っています`);
  if (typeof rule === 'function') { if (!rule(value)) errors.push(`${at}：決めた形と違います`); return errors; }
  if (value === null || typeof value !== 'object') { errors.push(`${at}：決めた形と違います`); return errors; }
  if ('list' in rule && !Array.isArray(rule)) {
    if (!Array.isArray(value)) errors.push(`${at}：一覧ではありません`);
    else value.forEach((v, i) => check(rule.list, v, `${at}[${i}]`, errors));
    return errors;
  }
  if ('map' in rule) { for (const [k, v] of Object.entries(value)) check(rule.map, v, `${at}.${k}`, errors); return errors; }
  if (rule.by) {
    if (!(value[rule.by] in rule.of)) errors.push(`${at}：公開しない種類の値です`);
    else check(rule.of[value[rule.by]], value, at, errors);
    return errors;
  }
  for (const k of Object.keys(value)) if (!(k in rule)) errors.push(`${at}.${k}：公開してよい項目の一覧にありません`);
  for (const k of Object.keys(rule)) if (k in value) check(rule[k], value[k], `${at}.${k}`, errors); else errors.push(`${at}.${k}：項目がありません`);
  return errors;
}

/** 公開データ（public.json の中身）の誤りの一覧。空なら合格 */
export const publicErrors = (pub) => check(SHAPE, pub, 'public', []);
