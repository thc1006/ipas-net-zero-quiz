// 題庫資料型別定義
// 對應 data/out/integrated_dataset.json 結構

import type { PracticePoolQualityFlag } from './practicePool';

/** 選項 */
export interface QuizOption {
  key: 'A' | 'B' | 'C' | 'D';
  text: string;
}

/** 一次改 id 的紀錄。再改一次時，這一筆整個放進新紀錄的 previous */
export interface QuestionRename {
  item_id: string;
  on: string;
  why: string;
  previous?: QuestionRename;
}

/**
 * 主庫題目共用 metadata（PR #68 加 sources + sources_verified_date；
 * Refs #69 — 改為明列欄位、移除 `[k: string]: unknown` 索引簽章使型別更嚴）
 */
export interface MainBankItemMetadata {
  /**
   * 「憑什麼相信這個答案」的**引用** —— 法條、CELEX、公告字號、ISO 條號、教材頁次。
   *
   * 它**不可以**是資料管線的註記。歷史上它曾經是：
   *   - `"sync_from_310"`（270 題）—— 意思是「答案從 questions.json（309 題的舊檔）
   *     **複製**過來」，而那個檔案 0 條來源、93% 的解析帶著捏造的引用編號。**複製不是查證。**
   *     （`questions.json` 已於 2026-07-14 刪除：app 從來不載入它，它卻與出貨資料
   *     有 8 題答案不一致 —— 保存的是更正**前**的錯答案，而回歸測試正對著它斷言。）
   *   - `"batch_verification"`（72 題）—— 沒說驗了什麼。
   *   - `"research_agent"`（14 題）—— AI 代理自評。
   * 這三種值已被搬到 `_legacy_pipeline_metadata.answer_origin`，並由
   * `metadata-honesty.test.ts` 擋住它們回來。
   *
   * 為什麼要緊：這個欄位是「改過答案就必須留下理由」那道 gate 的合法理由之一 ——
   * **如果它可以是 "sync_from_310"，那道 gate 就等於不存在。**
   */
  verification_source?: string;
  original_id?: string;
  /** 該題對應的 primary-source URL 陣列（PR #68 起寫入；季度 workflow 會 curl 驗） */
  sources?: string[];
  /**
   * 逐字引文 —— 「這句原文為什麼支持這個答案」。
   * `supports_option` 指向它撐住的那個選項；UI 取其中對應正解的那一條顯示為「答案依據」。
   */
  evidence?: {
    url?: string;
    quote?: string;
    supports_option?: string;
    note?: string;
    /** 非一手來源時標 'secondary'（與 evidence-manifest.json 的分級同步，有 gate 對帳） */
    authority?: string;
    /** 匯入工具建出來的引文帶這個標記（'tools/import_official_exam.py'）；重新匯入只換帶標記的 */
    generated_by?: string;
  }[];
  /** sources 上次 curl 驗 200 OK 的日期（YYYY-MM-DD） */
  sources_verified_date?: string;
  /** 這一題的**時效性內容**實際查證到哪一天。只有 time_sensitive 的題目才有。 */
  valid_as_of?: string;
  /** 答案被更正前的舊答案 */
  prior_answer?: string;
  /** 題幹被修潤過的紀錄（是「偏離」，不是「來源」—— 不要放進 verification_source） */
  stem_edit_note?: string;
  stem_edit_note_recorded_on?: string;

  /** 這一題改過 id 時的舊 id。使用者的進度與統計存的可能還是舊 id，見 data/renamed-questions.ts */
  renamed_from?: QuestionRename;

  /**
   * **名字在說謊的舊欄位** —— 保留歷史，但不再冒充證據。
   *
   * `answer_verified: true` 出現在**全部 773 題**上，包括後來被證實答案是錯的 15 題；
   * `sources_count: 3` 出現在 168 題上，而它們的 `sources` 根本不存在（幽靈計數）；
   * `confidence: high` 是自評，沒有依據。
   *
   * **一個叫「已查證」但其實沒查證的欄位，比沒有這個欄位危險得多** ——
   * 它會讓下一個人（或下一個 AI）跳過查證。詳見 `metadata-honesty.test.ts`。
   */
  _legacy_pipeline_metadata?: {
    answer_verified?: boolean;
    verification_date?: string;
    verification_batch?: string;
    sources_count?: number;
    confidence?: string;
    /** 舊的 verification_source，其實不是來源（sync_from_310 / batch_verification / research_agent） */
    answer_origin?: string;
    _why_moved?: string;
  };
}

/** 來源資訊 */
export interface QuizSource {
  source_id?: string;
  url?: string;
  publisher?: string;
  authority?: string;
  evidence?: {
    page?: number;
    quote?: string;
  };
}

/** 考科分類 */
export type ExamSubject = '考科1' | '考科2';

/** Gist 題目格式 */
export interface GistQuestion {
  index: number;
  number: number;
  stem: string;
  options: QuizOption[];
  answer: string | null;
  source: string;
  original_section: string;
  exam_subject: ExamSubject;
  explanation?: string;
  /** 品質旗標（PR #68 起部分主庫題目寫入 'time_sensitive' 等；Refs #69） */
  quality_flags?: PracticePoolQualityFlag[];
  /** 參考樣題的某一題就是這一題時才有（restore_from_source_pdf.py 的 DATASET_DUPLICATES） */
  official_sample?: OfficialSample;
  metadata?: MainBankItemMetadata;
}

/** 官方公告試題的出處。由 tools/import_official_exam.py 寫入；題幹、選項、答案都取自 iPAS 官網公告的 PDF。 */
export interface OfficialExam {
  /** 民國年-梯次，例如「115-01」＝115 年第一次 */
  session: string;
  /** 考試日期（YYYY-MM-DD） */
  exam_date: string;
  /** 科目代碼：L11 第一科、L12 第二科 */
  subject: string;
  /** 在該份公告試題裡的題號 */
  question_number: number;
}

/** iPAS 參考樣題的出處。由 tools/import_official_sample.py 寫入；題幹、選項、答案都取自 iPAS 官網的參考樣題 PDF。 */
export interface OfficialSample {
  /** 版次（民國年），例如 114 年版是「114」 */
  edition: string;
  /** 科目代碼：L11 第一科、L12 第二科 */
  subject: string;
  /** 在該份參考樣題那一科裡的題號 */
  question_number: number;
}

/*
 * 一題的答案有兩種寫法，二擇一：
 *   - 單一答案：answer（null 表示沒有標準答案）。
 *   - 官方公告任一個都給分（iPAS 的答案欄印「B或D」）：給分選項清單，而且沒有 answer。
 * 刻意不在 answer 旁邊多加一欄：那樣的話，漏改的地方會安靜地只認其中一個。現在直接取用 answer
 * 的程式編譯不過。讀答案一律經 utils/answer-key.ts。
 */
export type RawAnswerKey =
  | { answer: string | null; accepted_answers?: never }
  | { accepted_answers: readonly string[] };
export type RuntimeAnswerKey =
  | { answer: string | null; acceptedAnswers?: never }
  | { acceptedAnswers: readonly string[] };
export type RecordedAnswerKey =
  | { correctAnswer: string | null; acceptedAnswers?: never }
  | { acceptedAnswers: readonly string[] };

/** 補充題目格式 */
export type UniqueQuestion = UniqueQuestionBase & RawAnswerKey;

export interface UniqueQuestionBase {
  item_id: string;
  year: number | null;
  year_confidence?: string;
  credential?: string;
  level?: string | null;
  topic_tags?: string[];
  question_type?: string;
  stem: string;
  options: QuizOption[];
  explanation?: string | null;
  source?: QuizSource;
  alt_sources?: string[];
  evidence_quote?: string;
  notes?: string;
  exam_subject: ExamSubject;
  subject_confidence?: number;
  _quality_score?: number;
  /** 品質旗標（PR #68 起部分主庫題目寫入 'time_sensitive' 等；Refs #69） */
  quality_flags?: PracticePoolQualityFlag[];
  /** 官方公告試題才有 */
  official_exam?: OfficialExam;
  /** 參考樣題才有 */
  official_sample?: OfficialSample;
  metadata?: MainBankItemMetadata;
}

/** 統一的題目格式（用於測驗邏輯） */
export type QuizQuestion = QuizQuestionBase & RuntimeAnswerKey;

export interface QuizQuestionBase {
  id: string;
  stem: string;
  options: QuizOption[];
  /**
   * 未能對應到考科時為 null。
   *
   * 這裡刻意允許 null：先前為了滿足 strict type 而 fallback 成 '考科2'，
   * 結果 154 題練習池裡有 83 題 subject 是 null，全部被靜默算進考科二 ——
   * 抽題池與備考統計都會被污染。單科篩選用 === 比較，null 自然被排除。
   */
  subject: ExamSubject | null;
  sourceType: 'gist' | 'unique' | 'practice_pool';
  year?: number | null;
  hasAnswer: boolean;
  /** Curl 實測通過的引用 URL（來自 metadata.sources），UI 渲染為「參考來源」 */
  sources?: string[];
  /**
   * 撐住正解的那一句逐字原文（來自 metadata.evidence），UI 渲染為「答案依據」。
   *
   * 為什麼要顯示：這些引文一直只存在資料裡，畫面上只看得到一排來源連結。
   * 於是「教材原文」與「某篇部落格」在使用者眼中份量相同 —— 而答案其實是前者撐住的。
   */
  evidence?: {
    quote: string;
    url: string;
    authority?: string;
    /**
     * 官方題目：依據就是官方 PDF 上的這一題時，PDF 印的答案（公告試題的答案欄、參考樣題的「解答」）與題目在
     * PDF 的位置。引文只印得出題目本身，UI 另外寫出這一行，框裡才有一句話說出答案。
     */
    official?: { kind: 'exam' | 'sample'; answer: string; reference: string };
  };
  /** 官方公告試題的出處（場次、考試日期、科目、題號）；UI 在題卡上標出來 */
  officialExam?: OfficialExam;
  /** 參考樣題的出處（版次、科目、題號）；UI 在題卡上標出來 */
  officialSample?: OfficialSample;
  /** 解析文字（UI 顯示用），可能為空 */
  explanation?: string | null;
  /** 練習池題目專屬：UI 用以渲染來源徽章；主題庫題不帶 */
  provenance?: {
    source_type: 'external_mock' | 'ai_generated';
    source_origin?: string;
    verified_date?: string;
    verify_verdict?: string;
  };
  /** 練習池題目品質旗標（時效 / 爭議 / 低信心 / 等） */
  qualityFlags?: PracticePoolQualityFlag[];
}

/** 題庫資料集 */
export interface QuizDataset {
  meta: {
    title: string;
    generated_at: string;
    sources: string[];
    total_questions: number;
    gist_questions: number;
    our_unique_questions: number;
    corrections_applied: number;
    by_subject: {
      考科1: number;
      考科2: number;
    };
    with_answer: number;
  };
  gist_items: GistQuestion[];
  our_unique_items: UniqueQuestion[];
}

/** 測驗模式 */
export type QuizMode = 'practice' | 'exam' | 'review';

/** 星號與待複習錯題（Discussion #1）。名單在使用者的瀏覽器裡（utils/review-storage.ts），不在題目資料上 */
export type ReviewSource = 'review:starred' | 'review:wrong' | 'review:both';

/**
 * 題目來源（#128）：'all' 是全部題目；'official' 是官方題目（公告試題與參考樣題）；'exam:115-01' 只出那一場
 * 公告試題，'sample:114' 只出那一版參考樣題。判斷依據是資料上的標記（officialExam、officialSample），
 * 不是題號或文字（utils/question-source.ts）。
 */
export type QuestionSource = 'all' | 'official' | `exam:${string}` | `sample:${string}` | ReviewSource;

/** 測驗配置 */
export interface QuizConfig {
  mode: QuizMode;
  subject: ExamSubject | 'all';
  questionCount: number;
  shuffleQuestions: boolean;
  // shuffleOptions 已移除（2026-07）。它是一段**不可達、零測試、而且啟用會壞掉**的死碼：
  //   - HomePage 從來沒有它的開關，預設 false，**沒有任何使用者能打開它**
  //   - 每一個測試都寫死 shuffleOptions: false，`true` 那條分支一行都沒跑過
  //   - 它洗的是 {key,text} 物件陣列，但 QuestionCard 直接印 option.key 當字母
  //     —— 真的啟用，畫面會變成「C. … A. … D. … B. …」
  //
  // 而且它本來也不該存在：主題庫是從來源 PDF 分欄重建的，選項順序有證據鏈
  // （--verify 逐題比對），執行期洗牌會讓畫面上的題目與已驗證的來源不一致。
  // 練習池原本的答案偏斜（永遠選 B 得 60 分）已在資料層重排解決（χ²=0.02）。
  /** 是否將加強練習池題目混入抽題範圍（須使用者已 opt-in）；只出官方題目時一律不混 */
  includePracticePool?: boolean;
  /**
   * 題目來源。沒有這個欄位（舊版存下的進度與結果）等同 'all'：行為與加入這個欄位之前完全相同。
   */
  questionSource?: QuestionSource;
  showAnswerImmediately: boolean;
}

/** 答題來源分類 — ResultPage 用來分組統計，主題庫 vs 模擬 vs AI 產題 */
export type AnswerSourceCategory = 'main_bank' | 'external_mock' | 'ai_generated';

/** 答題紀錄 */
export type AnswerRecord = AnswerRecordBase & RecordedAnswerKey;

export interface AnswerRecordBase {
  questionId: string;
  selectedAnswer: string | null;
  isCorrect: boolean | null;
  timeSpent: number;
  timestamp: number;
  /**
   * 題目來源分類（記錄當下從題目推導，避免 ResultPage 反查時找不到 pool 題目）
   * 'main_bank' = 主題庫；'external_mock' / 'ai_generated' = 練習池
   */
  sourceCategory?: AnswerSourceCategory;
}

/** 測驗結果 */
export interface QuizResult {
  config: QuizConfig;
  startTime: number;
  endTime: number;
  totalTime: number;
  answers: AnswerRecord[];
  /**
   * 當次測驗實際出過的題目快照。
   *
   * 為什麼要帶：結果頁原本用 getQuestionById() 反查，而那個索引只由**主題庫**組成 ——
   * 練習池題查不到就整張錯題卡 `return null`，題幹、正解、解析、來源、回報連結全部消失，
   * 匯出的 stem 也會是空字串。帶快照同時解決另一個問題：部署後題庫內容若變動，
   * 結果頁顯示的仍是作答當下那一版。
   */
  questions: QuizQuestion[];
  score: number;
  totalAnswerable: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  /** 這一場讓待複習清單有什麼變動（結果頁的摘要）；寫入失敗是 null，舊的結果沒有這個欄位 */
  reviewSummary?: { added: number; removed: number } | null;
}

/** 無障礙設定 */
export interface AccessibilitySettings {
  darkMode: boolean;
  highContrast: boolean;
  cvdMode: 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia';
  fontSize: 'normal' | 'large' | 'xlarge';
}

/** 應用程式狀態 */
export interface AppState {
  currentView: 'home' | 'quiz' | 'result' | 'settings';
  quizConfig: QuizConfig | null;
  currentQuestionIndex: number;
  answers: AnswerRecord[];
  quizResult: QuizResult | null;
  accessibility: AccessibilitySettings;
}
