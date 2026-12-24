// 解析是誰寫的。題目頁與結果頁的錯題卡用同一份說法：兩邊各寫各的時候，結果頁把 AI 產題與
// 第三方模擬題的解析都掛成「題庫解析」
import type { PracticePoolSourceType } from '../types/practicePool';

export function explanationAttribution(
  sourceType: PracticePoolSourceType | undefined
): { label: string; caveat: string | null } {
  if (sourceType === 'ai_generated') return { label: 'AI 產題解析', caveat: '未經人工逐題審核' };
  if (sourceType === 'external_mock') return { label: '外部模擬題解析', caveat: '第三方撰寫，非本題庫' };
  return { label: '題庫解析', caveat: null };
}
