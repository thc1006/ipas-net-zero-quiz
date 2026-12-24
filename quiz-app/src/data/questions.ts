// 題庫資料模組
// 由 integrated_dataset.json 轉換而來
// 產生時間：2026-01-22

import type {
  QuizDataset,
  QuizQuestion,
  GistQuestion,
  UniqueQuestion,
  ExamSubject,
  QuestionSource,
} from '../types/quiz';
import { isQuestionScorable } from '../utils/scorable';
import { sourceCandidates } from '../utils/question-source';

// 載入原始資料（build 時會被 Vite 處理）
import rawData from './integrated_dataset.json';
import { dedupeByContent as sharedDedupe } from '../utils/question-identity';
import { officialExamReference, officialSampleReference } from '../utils/official-exam';
import { acceptedKeys, formatKeys, runtimeKey } from '../utils/answer-key';

/** 原始題庫資料 */
export const dataset: QuizDataset = rawData as QuizDataset;

/** 題庫統計 */
export const stats = {
  total: dataset.meta.total_questions,
  subject1: dataset.meta.by_subject['考科1'],
  subject2: dataset.meta.by_subject['考科2'],
  withAnswer: dataset.meta.with_answer,
  gistCount: dataset.meta.gist_questions,
  uniqueCount: dataset.meta.our_unique_questions,
};

/**
 * 蒐集一題所有可顯示的來源 URL。
 *
 * 兩個欄位都要看：
 *   metadata.sources[]  —— 大部分題目用這個
 *   source.url          —— 由來源 PDF 重建的 230 題用這個（結構化的 source 物件）
 *
 * 先前 UI 只讀 metadata.sources，於是那 230 題**明明有指向來源 PDF 的連結，
 * 卻永遠不會顯示出來** —— 學生本來可以點進去看原始題目，卻看不到。
 * 「每題附來源」這個賣點，有一半是因為 UI 沒讀而落空的。
 *
 * 注意 gist 題目的 source 是字串 'gist'（不是物件），要濾掉。
 */
function collectSources(q: {
  metadata?: { sources?: string[] };
  source?: unknown;
}): string[] | undefined {
  const urls = [...(q.metadata?.sources ?? [])];
  const src = q.source;
  if (src && typeof src === 'object' && 'url' in src) {
    const u = (src as { url?: unknown }).url;
    if (typeof u === 'string' && /^https?:\/\//.test(u)) urls.push(u);
  }
  const uniq = [...new Set(urls.filter((u) => typeof u === 'string' && /^https?:\/\//.test(u)))];
  return uniq.length > 0 ? uniq : undefined;
}

/** evidence 只接受 https —— 這條字串會直接進 href，不能讓 javascript: 之類的東西通過。 */
function safeEvidenceUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 挑出「撐住正解」的那一句逐字引文 —— **找不到就不顯示，不猜**。
 *
 * 這裡刻意 fail-closed。第一版寫成「找不到標記就退回第一條」，那等於把
 * 「這題從哪抄來的」或「支持別的選項」的引文，掛在「答案依據」四個字下面 ——
 * 標題承諾它證明了正解，實際上沒有。全庫實測：764 題有引文，其中 756 題的引文
 * 明確標了 supports_option 等於正解且附 https 來源；把那 8 題沒標記的排除掉，
 * 遠比讓它們冒充答案依據安全。
 *
 * 四個條件缺一不可：有標準答案、supports_option 對上正解、引文夠長、來源是 https。
 */
export function pickEvidence(q: {
  answer?: string | null;
  accepted_answers?: readonly string[];
  metadata?: {
    evidence?: {
      url?: string;
      quote?: string;
      supports_option?: string;
      authority?: string;
    }[];
  };
}): { quote: string; url: string; authority?: string } | undefined {
  const keys = acceptedKeys(q).filter(Boolean);
  if (keys.length === 0) return undefined;
  const list = q.metadata?.evidence;
  if (!Array.isArray(list)) return undefined;

  for (const e of list) {
    if (e.supports_option === undefined || !keys.includes(e.supports_option)) continue;
    const quote = (e.quote ?? '').trim();
    if (quote.length < 8) continue;
    const url = safeEvidenceUrl(e.url);
    if (!url) continue;
    return e.authority ? { quote, url, authority: e.authority } : { quote, url };
  }
  return undefined;
}

/**
 * 將 Gist 題目轉換為統一格式
 */
function convertGistQuestion(q: GistQuestion): QuizQuestion {
  return {
    id: `gist-${q.index}`,
    stem: q.stem,
    options: q.options,
    answer: q.answer,
    subject: q.exam_subject,
    sourceType: 'gist',
    year: null,
    hasAnswer: q.answer !== null,
    // 主題庫 raw data 有 quality_flags，先前沒帶進 runtime ——
    // 於是題目標了 ambiguous 也永遠到不了 isQuestionScorable()。
    qualityFlags: q.quality_flags ?? [],
    sources: collectSources(q),
    evidence: withOfficialAnswer(q, pickEvidence(q)),
    explanation: q.explanation,
    ...(q.official_sample ? { officialSample: q.official_sample } : {}),
  };
}

/**
 * 這一題的官方 PDF。題庫題寫在出處（source.url）；主庫配對的那一題（gist，restore_from_source_pdf.py 的
 * DATASET_DUPLICATES）出處只寫 'gist'，PDF 是參考樣題匯入工具寫的那一則引文的網址
 * （data/official-sample.test.ts 拿 manifest 核對過：那一則恰好一則、網址就是樣題 PDF）。
 */
function officialPdfUrl(q: UniqueQuestion | GistQuestion): string | undefined {
  if (typeof q.source !== 'string') return safeEvidenceUrl(q.source?.url);
  const own = q.metadata?.evidence?.find(
    (e) => e.generated_by === 'tools/import_official_sample.py'
  );
  return safeEvidenceUrl(own?.url);
}

/**
 * 官方題目的引文裡有官方 PDF 上的這一題（支持正解）時，帶出 PDF 印的答案（公告試題的答案欄、參考樣題的
 * 「解答」）與題目出處（哪一場或哪一版、哪一科、第幾題）。
 *
 * 引文只印得出題目本身（題幹與四個選項），UI 靠這一行才有一句話說出答案。
 * 看的是這一題所有的引文，不只畫面挑中的那一則（#148）：題目另有法條或《巴黎協定》的引文時，那一則排在
 * 前面、被 pickEvidence 挑中，以前這一行就不見了。官方答案說的是這一題，不是那一則引文。
 * 網址兩邊都正規化再比：source.url 是資料裡的原樣，寫著未編碼中文或大寫主機名的網址
 * 直接比會對不上，整場的答案行就安靜地消失。
 */
export function withOfficialAnswer(
  q: UniqueQuestion | GistQuestion,
  evidence: QuizQuestion['evidence']
): QuizQuestion['evidence'] {
  const exam = 'official_exam' in q ? q.official_exam : undefined;
  const keys = acceptedKeys(q).filter(Boolean);
  if ((!exam && !q.official_sample) || !evidence || keys.length === 0) return evidence;
  const pdf = officialPdfUrl(q);
  const fromPdf = (q.metadata?.evidence ?? []).some(
    (e) =>
      e.supports_option !== undefined &&
      keys.includes(e.supports_option) &&
      (e.quote ?? '').trim().length >= 8 &&
      pdf !== undefined &&
      safeEvidenceUrl(e.url) === pdf
  );
  if (!fromPdf) return evidence;
  // 出處寫出場次或版次：115 年第二次匯入之後，結果頁上「第一科第 1 題」就分不出是哪一場
  const official = exam
    ? { kind: 'exam' as const, answer: formatKeys(q), reference: officialExamReference(exam) }
    : { kind: 'sample' as const, answer: formatKeys(q), reference: officialSampleReference(q.official_sample!) };
  return { ...evidence, official };
}

/**
 * 將補充題目轉換為統一格式
 */
function convertUniqueQuestion(q: UniqueQuestion): QuizQuestion {
  return {
    id: q.item_id,
    stem: q.stem,
    options: q.options,
    ...runtimeKey(q),
    subject: q.exam_subject,
    sourceType: 'unique',
    year: q.year,
    hasAnswer: acceptedKeys(q).length > 0,
    // 主題庫 raw data 有 quality_flags，先前沒帶進 runtime ——
    // 於是題目標了 ambiguous 也永遠到不了 isQuestionScorable()。
    qualityFlags: q.quality_flags ?? [],
    sources: collectSources(q),
    evidence: withOfficialAnswer(q, pickEvidence(q)),
    explanation: q.explanation ?? undefined,
    ...(q.official_exam ? { officialExam: q.official_exam } : {}),
    ...(q.official_sample ? { officialSample: q.official_sample } : {}),
  };
}

/** 所有題目（統一格式） */
export const allQuestions: QuizQuestion[] = [
  ...dataset.gist_items.map(convertGistQuestion),
  ...dataset.our_unique_items.map(convertUniqueQuestion),
];

/** 考科一題目 */
export const subject1Questions = allQuestions.filter(
  (q) => q.subject === '考科1'
);

/** 考科二題目 */
export const subject2Questions = allQuestions.filter(
  (q) => q.subject === '考科2'
);

/** 有答案的題目 */
export const questionsWithAnswer = allQuestions.filter((q) => isQuestionScorable(q));

/**
 * 依據考科取得題目
 */
export function getQuestionsBySubject(
  subject: ExamSubject | 'all'
): QuizQuestion[] {
  if (subject === 'all') return allQuestions;
  return allQuestions.filter((q) => q.subject === subject);
}

/**
 * 只出官方題目時的抽題範圍（#128）：主題庫裡帶對應官方標記、考科相符、有標準答案的題目，
 * 照原卷順序排列，依內容去重（規則見 utils/question-source.ts 的 sourceCandidates）。
 *
 * source 是 'all' 時不走這裡：startQuiz 原本的抽題路徑一行不動，行為與加入這個功能之前完全相同。
 */
export function getSourceCandidates(
  subject: ExamSubject | 'all',
  source: QuestionSource
): QuizQuestion[] {
  return sourceCandidates(allQuestions, subject, source);
}

/**
 * 依「內容」去重（題幹 + 選項集合），而非依 id。
 *
 * 抽題是依 id 洗牌的，所以不會抽到同一個 item 兩次 —— 但同一道題目可能存在於
 * 兩個不同的 item。同科內的那種已經在資料層移除；剩下的是**跨科重複**
 * （考科一與考科二各有一份）：資料上必須兩份都留著，否則只考一科的考生會少一題，
 * 但在「全部」模式下兩份會被合在同一個池子裡，同一份考卷就會出現兩次。
 *
 * 所以在「抽題」這一層依內容去重，資料層不動。
 */
export function dedupeByContent(qs: QuizQuestion[]): QuizQuestion[] {
  // 指紋的定義搬到 utils/question-identity.ts，與 CI 的重複檢查**共用同一套**。
  //
  // 原本這裡是 `.replace(/\s+/g, '')` —— **只剝空白**，而 CI 的 gate 用的是
  // NFKC + 剝掉標點與分隔符。兩套定義不一致的後果：CI 擋得住的重複，
  // 使用者的考卷上照樣會出現兩次（實測有 5 組重複是被 U+2011/U+2013 連字號、
  // 「」vs “”、臺/台 遮住的）。gate 與執行期對「同一題」的定義必須是同一個。
  return sharedDedupe(qs);
}

/**
 * 取得隨機題目
 */
export function getRandomQuestions(
  count: number,
  subject: ExamSubject | 'all' = 'all',
  onlyWithAnswer = false
): QuizQuestion[] {
  let pool = dedupeByContent(getQuestionsBySubject(subject));
  if (onlyWithAnswer) {
    pool = pool.filter((q) => isQuestionScorable(q));
  }

  // Fisher-Yates 洗牌演算法
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  return shuffled.slice(0, Math.min(count, shuffled.length));
}
/**
 * 從自訂題庫池中隨機抽題（用於混合主題庫 + 練習池等情境）
 */
export function getRandomQuestionsFromPool(
  pool: QuizQuestion[],
  count: number,
  subject: ExamSubject | 'all' = 'all',
  onlyWithAnswer = false
): QuizQuestion[] {
  let filtered = dedupeByContent(
    subject === 'all' ? pool : pool.filter((q) => q.subject === subject)
  );
  if (onlyWithAnswer) filtered = filtered.filter((q) => isQuestionScorable(q));
  const shuffled = [...filtered];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, Math.min(count, shuffled.length));
}


/**
 * id → 題目索引。allQuestions 的 id 保證唯一（cross-bank-integrity 有 gate 守），
 * 故 Map 與線性 find 等價，但把 getQuestionById 由 O(n) 降為 O(1)。
 * 這對 #106 的持久化最小化很關鍵：saveProgress 每次 state 變動就對每題呼叫一次。
 */
const questionsById = new Map(allQuestions.map((q) => [q.id, q]));

/**
 * 依據 ID 取得題目
 */
export function getQuestionById(id: string): QuizQuestion | undefined {
  return questionsById.get(id);
}

/** 這些 id 有沒有主題庫以外的題目（星號與待複習錯題的名單可能有練習池題；有才需要載入練習池） */
export function hasIdsOutsideMainBank(ids: readonly string[]): boolean {
  return ids.some((id) => !questionsById.has(id));
}

/**
 * 搜尋題目（題幹關鍵字）
 */
export function searchQuestions(keyword: string): QuizQuestion[] {
  const normalizedKeyword = keyword.toLowerCase().trim();
  if (!normalizedKeyword) return [];

  return allQuestions.filter((q) =>
    q.stem.toLowerCase().includes(normalizedKeyword)
  );
}

/**
 * 取得相似題目（簡單的關鍵字比對）
 */
export function getSimilarQuestions(
  questionId: string,
  maxResults = 5
): QuizQuestion[] {
  const question = getQuestionById(questionId);
  if (!question) return [];

  // 提取題幹中的關鍵字（簡單分詞）
  const keywords = question.stem
    .replace(/[？?。，、：；「」（）[\]【】]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  // 計算每題的相似度分數
  // 排除無標準答案的題（answer=null，已排除計分）—— 相似題是給使用者對照作答用的，
  // 出一題「沒有正解可對」的相似題只會困惑（同 useQuiz 抽題層的處理，Refs #93/#94/#95）。
  const scored = allQuestions
    .filter((q) => q.id !== questionId && isQuestionScorable(q))
    .map((q) => {
      let score = 0;
      // 同考科加分
      if (q.subject === question.subject) score += 2;

      // 關鍵字匹配
      keywords.forEach((kw) => {
        if (q.stem.includes(kw)) score += 1;
      });

      return { question: q, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, maxResults).map((item) => item.question);
}
