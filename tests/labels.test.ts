// 選択肢の一致（監査 DATA-3）：スキーマ（データ検証の正本）の enum と、画面の表示名（labels.ts）が同じ値をそろえているか
// スキーマにだけ値を足すと、データ検証は通るのに画面に表示名が出ない（値そのものが出る）。その取りこぼしを防ぐ
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BENEFIT_LABELS,
  BINDING_LABELS,
  BOOK_TYPE_LABELS,
  COLOR_MODE_LABELS,
  PRINTING_METHOD_LABELS,
  SIZE_LABELS,
} from '../src/lib/labels.ts';

const schema = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'schemas', 'fair.schema.json'), 'utf8'));
const itemsEnum = (name: string): string[] => schema.properties[name].items.enum;

const pairs: [string, Record<string, string>][] = [
  ['sizes', SIZE_LABELS],
  ['binding', BINDING_LABELS],
  ['book_types', BOOK_TYPE_LABELS],
  ['printing_methods', PRINTING_METHOD_LABELS],
  ['color_modes', COLOR_MODE_LABELS],
  ['benefit_types', BENEFIT_LABELS],
];

for (const [name, labels] of pairs) {
  test(`スキーマの ${name} と表示名が同じ値をそろえている`, () => {
    assert.deepEqual([...itemsEnum(name)].sort(), Object.keys(labels).sort());
    for (const value of itemsEnum(name)) assert.ok(labels[value]?.trim(), `${name}: ${value} の表示名が空`);
  });
}
