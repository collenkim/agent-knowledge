import type { DatabaseSync } from 'node:sqlite';
import { wordsOf } from '../parsing/tokenize.js';
import { selectItems, type SqlPredicate } from './scope.js';
import { fieldsOf, itemTokenCount, segmentsOf, type SearchUnit } from './units.js';

// 외부 제공자 없이 낱말과 문자 2·3그램의 희소 벡터를 만든다. 짧은 낱말도 독립 좌표로 남긴다.
function features(text: string): Map<string, number> {
  const vector = new Map<string, number>();
  const add = (key: string, weight: number) => vector.set(key, (vector.get(key) ?? 0) + weight);
  for (const word of wordsOf(text.normalize('NFC').toLowerCase())) {
    add('=' + word, 2);
    const chars = Array.from(word);
    for (const n of [2, 3]) for (let i = 0; i + n <= chars.length; i++) add(chars.slice(i, i + n).join(''), 1);
  }
  let norm = 0;
  for (const value of vector.values()) norm += value * value;
  if (norm) for (const [key, value] of vector) vector.set(key, value / Math.sqrt(norm));
  return vector;
}

export function cosineFor(query: string): (unit: SearchUnit) => number {
  const q = features(query);
  return ({ fields }) => {
    const doc = features([fields.key_aliases, fields.title, fields.title, fields.headings, fields.body].join(' '));
    let dot = 0;
    for (const [key, value] of q) dot += value * (doc.get(key) ?? 0);
    return Math.min(1, dot);
  };
}

// FTS 일치가 없는 항목도 찾되 상태·세대·문서·프로젝트 조건을 통과한 행만 읽는다.
export function vectorUnits(db: DatabaseSync, predicate: SqlPredicate, segments: boolean): SearchUnit[] {
  return selectItems(db, predicate, { sql: '1', params: [] }).flatMap<SearchUnit>(item => {
    const rows = segments ? segmentsOf(db, item.pk) : [];
    return rows.length ? rows.map(segment => ({ item, segment, fields: fieldsOf(item, segment.content), tokenCount: segment.tokenCount }))
      : [{ item, segment: null, fields: fieldsOf(item), tokenCount: itemTokenCount(item) }];
  });
}
