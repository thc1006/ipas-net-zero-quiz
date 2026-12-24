// 讀答案的唯一入口。一題的答案有兩種寫法（types/quiz.ts）：單一答案（answer），或官方公告任一個都給分
// （acceptedAnswers，沒有 answer）。判分、標示、顯示都經過這裡，兩種寫法才不會在某一處被漏掉
import type { RecordedAnswerKey, RuntimeAnswerKey } from '../types/quiz';

/** 題庫原始資料、執行期的題目、作答紀錄三種形狀的答案欄位 */
export interface AnswerKeyHolder {
  answer?: string | null;
  correctAnswer?: string | null;
  acceptedAnswers?: readonly string[];
  accepted_answers?: readonly string[];
}

/** 這一題給分的選項；沒有標準答案是空陣列 */
export function acceptedKeys(x: AnswerKeyHolder): readonly string[] {
  const many: unknown = x.acceptedAnswers ?? x.accepted_answers;
  // 續作的進度來自 localStorage，可能是任何形狀
  if (many !== undefined) return Array.isArray(many) ? (many as string[]) : [];
  const one = x.answer ?? x.correctAnswer;
  return one === null || one === undefined ? [] : [one];
}

export function isAccepted(x: AnswerKeyHolder, picked: string | null | undefined): boolean {
  return picked !== null && picked !== undefined && acceptedKeys(x).includes(picked);
}

export function isAnyOf(x: AnswerKeyHolder): boolean {
  return acceptedKeys(x).length > 1;
}

/** 單一答案叫「正確答案」；任一個都給分叫「給分答案」 */
export function answerLabel(x: AnswerKeyHolder): string {
  return isAnyOf(x) ? '給分答案' : '正確答案';
}

/** 給人看的寫法：「B」「B 或 D」 */
export function formatKeys(x: AnswerKeyHolder): string {
  return acceptedKeys(x).join(' 或 ');
}

export function sameKeys(a: AnswerKeyHolder, b: AnswerKeyHolder): boolean {
  const x = acceptedKeys(a);
  const y = acceptedKeys(b);
  return x.length === y.length && x.every((key) => y.includes(key));
}

/** 題庫原始資料 → 執行期題目的答案欄位 */
export function runtimeKey(
  raw: { answer?: string | null; accepted_answers?: readonly string[] }
): RuntimeAnswerKey {
  return raw.accepted_answers !== undefined
    ? { acceptedAnswers: raw.accepted_answers }
    : { answer: raw.answer ?? null };
}

/** 執行期題目 → 作答紀錄的答案欄位。單一答案沿用 correctAnswer，已存下的續作進度照樣讀得懂 */
export function recordedKey(q: RuntimeAnswerKey): RecordedAnswerKey {
  return q.acceptedAnswers !== undefined
    ? { acceptedAnswers: q.acceptedAnswers }
    : { correctAnswer: q.answer };
}
