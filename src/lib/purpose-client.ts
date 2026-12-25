// 条件で探す道具の動き。通信はせず、ページに埋め込んだデータだけで判定する。条件はURLに残す
import { jstToday } from './purpose-match.mjs';
import { conditionText, countText, esc, groupHtml, lookUp, restHtml, type Condition, type PublicData } from './purpose-search.ts';

const root = document.querySelector<HTMLElement>('[data-ps-tool]')!;
const { data, pages } = JSON.parse(document.getElementById('ps-data')!.textContent!) as { data: PublicData; pages: { href: string; title: string; conditions: Condition[] }[] };
const form = root.querySelector('form')!;
const $ = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-ps-${name}]`);
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | RadioNodeList | null;
const get = (name: string) => { const f = field(name); return !f ? '' : f instanceof HTMLInputElement && f.type === 'checkbox' ? (f.checked ? f.value : '') : f.value; };
const whole = (name: string) => { const n = Number(get(name)); return Number.isInteger(n) && n > 0 ? n : null; };
const today = jstToday();
const NAMES = ['pages', 'copies', 'format', 'structure', 'fastening', 'w', 'h', 'trim'];

/** 選ばれている条件と、それを外すときに空にする欄 */
function read(): { condition: Condition; clear: string[] }[] {
  const out: { condition: Condition; clear: string[] }[] = [];
  const n = whole('pages');
  const copies = whole('copies');
  const [w, h] = [whole('w'), whole('h')];
  if (n) out.push({ condition: { type: 'pages_at_least', n }, clear: ['pages'] });
  if (copies) out.push({ condition: { type: 'copies_exact', n: copies }, clear: ['copies'] });
  if (get('format')) out.push({ condition: { type: 'format', id: get('format') }, clear: ['format'] });
  if (get('structure')) out.push({ condition: { type: 'binding', structure: get('structure') }, clear: ['structure'] });
  if (get('fastening')) out.push({ condition: { type: 'binding', fastening: get('fastening') }, clear: ['fastening'] });
  if (w && h) out.push({ condition: { type: 'size', width: w, height: h }, clear: ['w', 'h'] });
  if (get('trim')) out.push({ condition: { type: 'custom_trim' }, clear: ['trim'] });
  return out;
}

function set(name: string, value: string) {
  const f = field(name);
  if (!f) return;
  if (f instanceof RadioNodeList) f.forEach((r) => ((r as HTMLInputElement).checked = (r as HTMLInputElement).value === value));
  else if (f instanceof HTMLInputElement && f.type === 'checkbox') f.checked = value === f.value;
  else f.value = value;
}

function draw() {
  const chosen = read();
  const conditions = chosen.map((c) => c.condition);
  const any = conditions.length > 0;
  $('now')!.hidden = !any;
  $('empty')!.hidden = any;
  const sizeError = $('size-error');
  if (sizeError) sizeError.hidden = Boolean(get('w')) === Boolean(get('h'));
  form.querySelectorAll<HTMLButtonElement>('[data-set]').forEach((b) => b.setAttribute('aria-pressed', String(get(b.dataset.set!) === b.dataset.value)));

  const query = new URLSearchParams(NAMES.map((n) => [n, get(n)]).filter(([, v]) => v)).toString();
  try { history.replaceState(null, '', query ? `?${query}` : location.pathname); } catch { /* 手元のファイルとして開いたときは、URLに残せないだけで検索は続ける */ }

  $('jump')!.hidden = !any;
  $('reset')!.hidden = !any;
  if (!any) { $('out')!.innerHTML = ''; $('count')!.textContent = ''; return; }

  const out = lookUp(data, conditions, today);
  $('count')!.textContent = `見つかった印刷所：${countText(out)}`;
  $('jump-text')!.textContent = countText(out);
  $('chips')!.innerHTML = chosen.map((c, i) => `<li><button type="button" data-clear="${i}">${esc(conditionText(c.condition))}<span aria-hidden="true"> ×</span><span class="visually-hidden">を外す</span></button></li>`).join('') + (chosen.length > 1 ? '<li><button type="button" data-clear="all">すべて外す</button></li>' : '');
  const same = pages.find((p) => JSON.stringify(p.conditions) === JSON.stringify(conditions));
  $('page')!.hidden = !same;
  $('page')!.innerHTML = same ? `<a href="${same.href}">選び方と注意点も読む：${esc(same.title)} →</a>` : '';
  const none = out.groups.length === 0 ? '<p class="ps-empty">条件に合うと確認できた印刷所は、まだありません。条件を1つ外すと見つかることがあります。</p>' : '';
  $('out')!.innerHTML = none + out.groups.map((g) => groupHtml(data, g)).join('') + restHtml(out, conditions, data.printers);
}

form.addEventListener('submit', (e) => e.preventDefault());
form.addEventListener('input', draw);
form.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-set]');
  if (!b) return;
  set(b.dataset.set!, get(b.dataset.set!) === b.dataset.value ? '' : b.dataset.value!);
  draw();
});
root.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-clear]');
  if (!b) return;
  const chosen = read();
  (b.dataset.clear === 'all' ? NAMES : chosen[Number(b.dataset.clear)].clear).forEach((n) => set(n, ''));
  draw();
  // 押したボタンは消えるので、読む位置を移す：条件の欄で外したら欄の先頭へ、結果の上で外したら結果の先頭へ
  (form.contains(b) ? form : document.getElementById('ps-results')!).focus({ preventScroll: true });
});
// 目的カードから細かい条件へ：折りたたみを開いて、その欄に移る
document.querySelectorAll<HTMLAnchorElement>('[data-ps-open]').forEach((a) =>
  a.addEventListener('click', (e) => {
    const target = document.getElementById(a.dataset.psOpen!);
    if (!target) return;
    e.preventDefault();
    const more = target.closest('details');
    if (more) more.open = true;
    const focus = target.matches('fieldset') ? target.querySelector<HTMLElement>('input')! : target;
    focus.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }),
);

// まとめページからは #pages=500 の形で来る（条件つきURLを検索エンジンに見せるリンクにしないため）
const handed = location.search === '' && location.hash.includes('=');
new URLSearchParams(handed ? location.hash.slice(1) : location.search).forEach((v, k) => { if (NAMES.includes(k)) set(k, v); });
if (['structure', 'fastening', 'w', 'h', 'trim'].some(get)) { const more = document.getElementById('ps-more') as HTMLDetailsElement | null; if (more) more.open = true; }
draw();
if (handed) document.getElementById('ps-results')!.scrollIntoView();
