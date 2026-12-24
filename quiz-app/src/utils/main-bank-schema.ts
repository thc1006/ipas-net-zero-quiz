// 主題庫（integrated_dataset.json）schema 輕量驗證
// 同 practice-pool-schema 風格；純 TS 無新依賴

import type {
  QuizDataset,
  GistQuestion,
  UniqueQuestion,
  ExamSubject,
} from '../types/quiz';
import { MAX_QUOTE_LENGTH, oversizedQuotes } from './practice-pool-schema';

/**
 * 考科代碼。**匯出**是刻意的：schemas/main-bank.schema.json 的 $defs/examSubject 必須與它
 * 完全相同，由 schema-contract.test.ts 釘住 —— 否則就是「同一個詞彙表兩份、其中一份會漂」，
 * 這個 repo 已經被同一種錯咬過四次。
 */
export const EXAM_SUBJECTS: ReadonlyArray<ExamSubject> = ['考科1', '考科2'];

export interface MainBankValidationError {
  path: string;
  message: string;
}

function checkQuotes(item: Record<string, unknown>, path: string, errs: MainBankValidationError[]): void {
  const evidence = isObj(item.metadata) ? item.metadata.evidence : undefined;
  for (const i of oversizedQuotes(evidence)) {
    errs.push({ path: `${path}.metadata.evidence[${i}].quote`, message: `longer than ${MAX_QUOTE_LENGTH} characters` });
  }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isExamSubject(v: unknown): v is ExamSubject {
  return typeof v === 'string' && (EXAM_SUBJECTS as ReadonlyArray<string>).includes(v);
}

function validateGist(g: unknown, idx: number, errs: MainBankValidationError[]): void {
  const path = `gist_items[${idx}]`;
  if (!isObj(g)) {
    errs.push({ path, message: 'not an object' });
    return;
  }
  if (typeof g.index !== 'number') errs.push({ path: `${path}.index`, message: 'must be number' });
  if (typeof g.stem !== 'string' || !g.stem) errs.push({ path: `${path}.stem`, message: 'missing/empty' });
  if (!Array.isArray(g.options) || g.options.length === 0) {
    errs.push({ path: `${path}.options`, message: 'must be non-empty array' });
  }
  if ('accepted_answers' in g) {
    errs.push({ path: `${path}.accepted_answers`, message: 'only official exam questions may have it' });
  }
  if (g.answer !== null && typeof g.answer !== 'string') {
    errs.push({ path: `${path}.answer`, message: 'must be string|null' });
  }
  if (!isExamSubject(g.exam_subject)) {
    errs.push({ path: `${path}.exam_subject`, message: `must be one of ${EXAM_SUBJECTS.join('|')}` });
  }
  if (g.official_sample !== undefined) validateOfficialSample(g.official_sample, `${path}.official_sample`, errs);
  checkQuotes(g, path, errs);
}

// 官方公告試題的出處。與 schemas/main-bank.schema.json#/$defs/officialExam 同一條規則：
// 兩份只要有一份較寬，壞資料就會從那一邊溜進來（schema-contract.test.ts 會拿同一批壞資料測兩邊）。
const OFFICIAL_EXAM_FIELDS = new Set(['session', 'exam_date', 'subject', 'question_number']);

function validateOfficialExam(o: unknown, path: string, errs: MainBankValidationError[]): void {
  if (!isObj(o)) {
    errs.push({ path, message: 'must be object' });
    return;
  }
  for (const k of Object.keys(o)) {
    if (!OFFICIAL_EXAM_FIELDS.has(k)) errs.push({ path: `${path}.${k}`, message: 'unknown field' });
  }
  if (typeof o.session !== 'string' || !/^\d{3}-(0[1-9]|[1-9]\d)$/.test(o.session)) {
    errs.push({ path: `${path}.session`, message: 'must look like 115-01 (round from 01)' });
  }
  if (typeof o.exam_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.exam_date)) {
    errs.push({ path: `${path}.exam_date`, message: 'must be YYYY-MM-DD' });
  }
  if (typeof o.subject !== 'string' || !/^L\d{2}$/.test(o.subject)) {
    errs.push({ path: `${path}.subject`, message: 'must look like L11' });
  }
  if (!Number.isInteger(o.question_number) || (o.question_number as number) < 1) {
    errs.push({ path: `${path}.question_number`, message: 'must be a positive integer' });
  }
}

// 參考樣題的出處。與 schemas/main-bank.schema.json#/$defs/officialSample 同一條規則（理由同上）。
// gist 題也可能帶：主庫那一題就是參考樣題的某一題時（DATASET_DUPLICATES），標記在它身上。
const OFFICIAL_SAMPLE_FIELDS = new Set(['edition', 'subject', 'question_number']);

function validateOfficialSample(o: unknown, path: string, errs: MainBankValidationError[]): void {
  if (!isObj(o)) {
    errs.push({ path, message: 'must be object' });
    return;
  }
  for (const k of Object.keys(o)) {
    if (!OFFICIAL_SAMPLE_FIELDS.has(k)) errs.push({ path: `${path}.${k}`, message: 'unknown field' });
  }
  if (typeof o.edition !== 'string' || !/^\d{3}$/.test(o.edition)) {
    errs.push({ path: `${path}.edition`, message: 'must look like 114' });
  }
  if (typeof o.subject !== 'string' || !/^L\d{2}$/.test(o.subject)) {
    errs.push({ path: `${path}.subject`, message: 'must look like L11' });
  }
  if (!Number.isInteger(o.question_number) || (o.question_number as number) < 1) {
    errs.push({ path: `${path}.question_number`, message: 'must be a positive integer' });
  }
}

// 答案二擇一：answer，或官方公告任一個都給分的 accepted_answers（只用於官方公告試題）。
// 與 schemas/main-bank.schema.json#/$defs/uniqueItem 同一條規則
function validateUniqueKey(u: Record<string, unknown>, path: string, errs: MainBankValidationError[]): void {
  const many = u.accepted_answers;
  if (many === undefined) {
    if (u.answer !== null && typeof u.answer !== 'string') {
      errs.push({ path: `${path}.answer`, message: 'must be string|null' });
    }
    return;
  }
  const keys: unknown[] = Array.isArray(many) ? many : [];
  if (
    keys.length < 2 ||
    new Set(keys).size !== keys.length ||
    !keys.every((k) => typeof k === 'string' && /^[ABCD]$/.test(k))
  ) {
    errs.push({ path: `${path}.accepted_answers`, message: 'must be 2-4 distinct keys from A-D' });
  }
  if ('answer' in u) errs.push({ path: `${path}.answer`, message: 'must be absent when accepted_answers is set' });
  if (u.official_exam === undefined) {
    errs.push({ path: `${path}.accepted_answers`, message: 'only official exam questions may have it' });
  }
}

function validateUnique(u: unknown, idx: number, errs: MainBankValidationError[]): void {
  const path = `our_unique_items[${idx}]`;
  if (!isObj(u)) {
    errs.push({ path, message: 'not an object' });
    return;
  }
  if (typeof u.item_id !== 'string' || !u.item_id) errs.push({ path: `${path}.item_id`, message: 'missing/empty' });
  if (typeof u.stem !== 'string' || !u.stem) errs.push({ path: `${path}.stem`, message: 'missing/empty' });
  if (!Array.isArray(u.options) || u.options.length === 0) {
    errs.push({ path: `${path}.options`, message: 'must be non-empty array' });
  }
  if (!isExamSubject(u.exam_subject)) {
    errs.push({ path: `${path}.exam_subject`, message: `must be one of ${EXAM_SUBJECTS.join('|')}` });
  }
  validateUniqueKey(u, path, errs);
  if (u.official_exam !== undefined) validateOfficialExam(u.official_exam, `${path}.official_exam`, errs);
  if (u.official_sample !== undefined) validateOfficialSample(u.official_sample, `${path}.official_sample`, errs);
  checkQuotes(u, path, errs);
}

export function validateMainBank(ds: unknown): MainBankValidationError[] {
  const errs: MainBankValidationError[] = [];
  if (!isObj(ds)) {
    errs.push({ path: '$', message: 'not an object' });
    return errs;
  }
  if (!isObj(ds.meta)) errs.push({ path: 'meta', message: 'missing or not object' });
  if (!Array.isArray(ds.gist_items)) {
    errs.push({ path: 'gist_items', message: 'must be array' });
  } else {
    ds.gist_items.forEach((g, i) => validateGist(g, i, errs));
  }
  if (!Array.isArray(ds.our_unique_items)) {
    errs.push({ path: 'our_unique_items', message: 'must be array' });
  } else {
    ds.our_unique_items.forEach((u, i) => validateUnique(u, i, errs));
  }
  // meta.total_questions vs actual count
  const meta = (ds as { meta?: { total_questions?: number } }).meta;
  if (
    isObj(meta) &&
    typeof meta.total_questions === 'number' &&
    Array.isArray(ds.gist_items) &&
    Array.isArray(ds.our_unique_items)
  ) {
    const actual = ds.gist_items.length + ds.our_unique_items.length;
    if (meta.total_questions !== actual) {
      errs.push({
        path: 'meta.total_questions',
        message: `mismatch: meta=${meta.total_questions} actual=${actual}`,
      });
    }
  }
  return errs;
}

export function assertMainBankValid(ds: unknown): asserts ds is QuizDataset {
  const errs = validateMainBank(ds);
  if (errs.length > 0) {
    const env = (import.meta as ImportMeta).env;
    const summary = errs.slice(0, 10).map((e) => `  ${e.path}: ${e.message}`).join('\n');
    const msg = `main-bank schema validation failed (${errs.length} error${errs.length > 1 ? 's' : ''}):\n${summary}${errs.length > 10 ? `\n  ...and ${errs.length - 10} more` : ''}`;
    if (env?.PROD) {
      console.warn(msg);
    } else {
      throw new Error(msg);
    }
  }
}

export type { GistQuestion, UniqueQuestion };
