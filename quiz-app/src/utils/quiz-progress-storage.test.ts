// Quiz progress storage 單元測試
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  saveProgress,
  loadProgress,
  loadResumableProgress,
  clearProgress,
  formatRelativeTime,
} from './quiz-progress-storage';
import type { QuizState } from '../hooks/useQuiz';
import { allQuestions } from '../data/questions';
import dataset from '../data/integrated_dataset.json';
import { officialSessions } from './question-source';
import { isQuestionScorable } from './scorable';
import type { RecordedAnswerKey } from '../types/quiz';
import { recordedKey } from './answer-key';

const STORAGE_KEY = 'ipas-quiz-in-progress-v2';
const LEGACY_STORAGE_KEY = 'ipas-quiz-in-progress'; // v1 舊 key

// test-setup.ts mock 了 localStorage 為 vi.fn()（getItem 回 undefined）；
// 此檔需真實 localStorage 行為（與 HomePage.test.tsx 同 pattern）
function installRealLocalStorage() {
  const store = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {
    value: {
      getItem: (k: string): string | null => store.get(k) ?? null,
      setItem: (k: string, v: string): void => {
        store.set(k, v);
      },
      removeItem: (k: string): void => {
        store.delete(k);
      },
      clear: (): void => {
        store.clear();
      },
      key: (i: number): string | null => Array.from(store.keys())[i] ?? null,
      get length(): number {
        return store.size;
      },
    },
    writable: true,
    configurable: true,
  });
}

beforeAll(() => {
  installRealLocalStorage();
});

// 使用真實 shape 的 config + questions 才能通過新加深的 isValidPayload 檢查
// （isActive=true 時要求 startTime: number、config: object、currentIndex 在 questions 範圍內）
const fakeConfig: QuizState['config'] = {
  mode: 'practice',
  subject: 'all',
  questionCount: 10,
  shuffleQuestions: false,

  showAnswerImmediately: true,
};
const fakeQuestions = Array.from({ length: 10 }, (_, i) => ({
  id: `q-${i}`,
  stem: `題目 ${i}`,
  options: [],
  answer: null,
  subject: '考科1',
})) as unknown as QuizState['questions'];

function makeState(overrides: Partial<QuizState> = {}): QuizState {
  return {
    isActive: true,
    questions: fakeQuestions,
    currentIndex: 0,
    answers: [],
    startTime: Date.now(),
    config: fakeConfig,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe('quiz-progress-storage', () => {
  // #150 把參考樣題的 id 改成來源代號，舊進度裡還是舊 id。資料驅動：下一次改名不用改這裡
  describe('改過 id 的題目', () => {
    const renames = (dataset.our_unique_items as { item_id: string; metadata?: { renamed_from?: { item_id: string } } }[])
      .filter((q) => q.metadata?.renamed_from)
      .map((q) => ({ oldId: q.metadata!.renamed_from!.item_id, newId: q.item_id }));
    const others = allQuestions.filter((q) => q.hasAnswer).slice(0, 2);

    function storeSave(
      questions: unknown[],
      answers: ({ questionId: string } & RecordedAnswerKey)[] = [],
      overrides: { key?: string; version?: number; config?: Partial<NonNullable<QuizState['config']>> } = {}
    ): void {
      localStorage.setItem(
        overrides.key ?? STORAGE_KEY,
        JSON.stringify({
          version: overrides.version ?? 2,
          savedAt: 1,
          state: {
            ...makeState({ currentIndex: 1 }),
            questions,
            answers,
            config: { ...fakeConfig, ...overrides.config },
          },
        })
      );
    }

    it.each(renames)('進度裡的 $oldId 續作成 $newId，作答紀錄跟著走', ({ oldId, newId }) => {
      const renamed = allQuestions.find((q) => q.id === newId)!;
      storeSave(
        [others[0].id, oldId, others[1].id],
        [
          { questionId: others[0].id, ...recordedKey(others[0]) },
          { questionId: oldId, ...recordedKey(renamed) },
        ]
      );

      const state = loadProgress()!.state;

      expect(state.questions.map((q) => q.id)).toEqual([others[0].id, newId, others[1].id]);
      expect(state.answers.map((a) => a.questionId)).toEqual([others[0].id, newId]);
      expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    });

    it.each(renames)('整題存下來的舊題 $oldId（題幹是舊的）一樣續作，換成現行題庫的題目', ({ oldId, newId }) => {
      const current = allQuestions.find((q) => q.id === newId)!;
      const stale = { ...current, id: oldId, stem: `${current.stem}（舊題幹）` };
      storeSave([others[0], stale], [{ questionId: oldId, ...recordedKey(current) }]);

      const state = loadProgress()!.state;

      expect(state.questions[1]).toBe(current);
      expect(state.answers[0].questionId).toBe(newId);
    });

    it('legacy v1 key 的舊進度也接得上', () => {
      const { oldId, newId } = renames[0];
      const current = allQuestions.find((q) => q.id === newId)!;
      storeSave([others[0], { ...current, id: oldId }], [], { key: LEGACY_STORAGE_KEY, version: 1 });

      expect(loadProgress()!.state.questions[1]).toBe(current);
    });

    it('只出官方題目的舊進度：改名後的題目仍算官方題，不會被來源檢查放棄', () => {
      const { oldId, newId } = renames[0];
      storeSave([oldId, oldId], [], { config: { questionSource: 'official' } });

      expect(loadProgress()!.state.questions.map((q) => q.id)).toEqual([newId, newId]);
    });

    it('續作之後再存，寫下去的是新 id', () => {
      const { oldId, newId } = renames[0];
      storeSave([others[0].id, oldId]);

      saveProgress(loadProgress()!.state);

      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
      expect(saved.state.questions).toEqual([others[0].id, newId]);
    });

    it('沒改過 id 的練習池題物件不受影響', () => {
      const pooled = { id: 'pool-1', stem: '練習池題', options: [], answer: 'A', subject: '考科1' };
      storeSave([others[0].id, pooled]);

      expect(loadProgress()!.state.questions[1]).toEqual(pooled);
    });

    it('整題存下來的物件 id 撞到主題庫、但沒改過 id：不換成主題庫那一題（minifyQuestion 就是為了這個才存整題）', () => {
      const collided = { ...others[1], stem: '練習池裡 id 撞號的題目' };
      storeSave([others[0].id, collided]);

      expect(loadProgress()!.state.questions[1]).toEqual(collided);
    });
  });

  describe('saveProgress', () => {
    it('isActive=true 時寫入 localStorage', () => {
      saveProgress(makeState({ isActive: true }));
      expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    });

    it('isActive=false 時 no-op（不覆寫既有資料）', () => {
      saveProgress(makeState({ isActive: true, currentIndex: 3 }));
      const before = localStorage.getItem(STORAGE_KEY);
      saveProgress(makeState({ isActive: false }));
      expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
    });

    it('payload 含 version + savedAt + state', () => {
      saveProgress(makeState());
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = JSON.parse(raw!);
      expect(parsed.version).toBe(2);
      expect(typeof parsed.savedAt).toBe('number');
      expect(parsed.state).toBeDefined();
    });
  });

  describe('loadProgress', () => {
    it('無資料時回 null', () => {
      expect(loadProgress()).toBeNull();
    });

    it('合法資料正確載入', () => {
      const state = makeState({ currentIndex: 5 });
      saveProgress(state);
      const loaded = loadProgress();
      expect(loaded?.state.currentIndex).toBe(5);
      expect(loaded?.version).toBe(2);
    });

    it('壞掉的 JSON 回 null 不 throw', () => {
      localStorage.setItem(STORAGE_KEY, 'not-json{{{');
      expect(loadProgress()).toBeNull();
    });

    it('shape 不符（version 不對）回 null 並清掉', () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ version: 999, savedAt: 0, state: {} })
      );
      expect(loadProgress()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    it('缺欄位（無 state.questions）回 null 並清掉', () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ version: 1, savedAt: 0, state: { isActive: true } })
      );
      expect(loadProgress()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });
  });

  // #106：主題庫題最小化為 id、練習池題保留完整物件；載入時重建。
  describe('最小化持久化（#106）', () => {
    it('主題庫題目序列化為 id 字串，載入後由題庫重建完整內容', () => {
      const realQ = allQuestions[0];
      saveProgress(
        makeState({
          questions: [realQ] as QuizState['questions'],
          currentIndex: 0,
        })
      );
      // localStorage 內只存 id 字串（payload 最小化，不含 stem/options/...）
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
      expect(parsed.state.questions[0]).toBe(realQ.id);
      // 載入後重建為與題庫一致的完整題目
      const loaded = loadProgress();
      expect(loaded?.state.questions[0]).toEqual(realQ);
    });

    it('非主題庫題目（id 不在題庫，如練習池）保留完整物件', () => {
      saveProgress(makeState()); // fakeQuestions：id q-0..q-9 不在題庫
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
      expect(typeof parsed.state.questions[0]).toBe('object');
      expect(parsed.state.questions[0].id).toBe('q-0');
      // 載入後物件原樣返回
      const loaded = loadProgress();
      expect(loaded?.state.questions[0].id).toBe('q-0');
    });

    it('混合題組：主題庫題存 id、其餘存物件，載入後題數與內容都正確', () => {
      const realQ = allQuestions[0];
      const poolQ = fakeQuestions[0]; // id q-0，不在題庫
      saveProgress(
        makeState({
          questions: [realQ, poolQ] as QuizState['questions'],
          currentIndex: 1,
        })
      );
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
      expect(parsed.state.questions[0]).toBe(realQ.id); // 主題庫 → 字串
      expect(typeof parsed.state.questions[1]).toBe('object'); // 練習池 → 物件
      const loaded = loadProgress();
      expect(loaded?.state.questions).toHaveLength(2);
      expect(loaded?.state.questions[0]).toEqual(realQ);
      expect(loaded?.state.questions[1].id).toBe('q-0');
      expect(loaded?.state.currentIndex).toBe(1);
    });

    it('v2 payload 內 id 已從題庫移除 → 放棄 resume（回 null 並清掉）', () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 0,
          state: {
            isActive: true,
            questions: ['__id_that_does_not_exist__'],
            currentIndex: 0,
            answers: [],
            startTime: 123,
            config: fakeConfig,
          },
        })
      );
      expect(loadProgress()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    it('payload 內含非法題目元素（null）→ 放棄 resume（回 null 並清掉）', () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 0,
          state: {
            isActive: true,
            questions: [null],
            currentIndex: 0,
            answers: [],
            startTime: 123,
            config: fakeConfig,
          },
        })
      );
      expect(loadProgress()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    it('v2 payload 重建成功但 currentIndex 越界 → 語意檢查在重建後擋下（回 null 並清掉）', () => {
      // 拆分 isValidEnvelope / isValidState 的重點：語意檢查必須跑在**重建後**的完整
      // state 上。此案 id 可重建（1 題）但 currentIndex 越界，須被 isValidState 擋下。
      const realQ = allQuestions[0];
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 0,
          state: {
            isActive: true,
            questions: [realQ.id], // 可重建
            currentIndex: 5, // 但越界（>= 1）
            answers: [],
            startTime: 123,
            config: fakeConfig,
          },
        })
      );
      expect(loadProgress()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    it('answers 含非法元素（null）→ 擋下（回 null 並清掉，避免 finishQuiz 對 null 取值 crash）', () => {
      const realQ = allQuestions[0];
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 0,
          state: {
            isActive: true,
            questions: [realQ.id], // 題目可正常重建
            currentIndex: 0,
            answers: [null], // 但 answers 有 null 元素
            startTime: 123,
            config: fakeConfig,
          },
        })
      );
      expect(loadProgress()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    it('v1（全物件）payload 仍可載入（向後相容）', () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 1,
          savedAt: 0,
          state: makeState({ currentIndex: 2 }),
        })
      );
      const loaded = loadProgress();
      expect(loaded?.version).toBe(1);
      expect(loaded?.state.currentIndex).toBe(2);
      expect(loaded?.state.questions).toHaveLength(10);
    });

    // #107 review G3：非 null 但缺 shape 的題目物件也要擋，否則 QuestionCard 讀 .options
    // 會 crash 進 ErrorBoundary，且壞資料沒清 → 每次重試都再 crash（poisoned state）。
    it('題目物件缺 shape（無 stem/options）→ 放棄 resume（回 null 並清掉）', () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 0,
          state: {
            isActive: true,
            questions: [{ id: 'x', hasAnswer: true }], // 非 null 物件但缺 stem/options
            currentIndex: 0,
            answers: [],
            startTime: 123,
            config: fakeConfig,
          },
        })
      );
      expect(loadProgress()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    // #107 review G3 補強：options 陣列的元素也要有 key/text，否則 QuestionCard 對 null 取
    // .text/.key 一樣 crash（QuestionCard.tsx: options.map(o => o.text)、o.text.startsWith）。
    it('題目 options 元素缺 key/text（如 [null]）→ 放棄 resume（回 null 並清掉）', () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 0,
          state: {
            isActive: true,
            questions: [{ id: 'x', stem: 's', options: [null] }],
            currentIndex: 0,
            answers: [],
            startTime: 123,
            config: fakeConfig,
          },
        })
      );
      expect(loadProgress()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    it('題目 options 元素完整（key/text 皆字串）→ 正常載入', () => {
      const q = {
        id: 'q-ok',
        stem: 's',
        options: [{ key: 'A', text: '甲' }],
        answer: 'A',
        subject: '考科1',
        hasAnswer: true,
      };
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 0,
          state: {
            isActive: true,
            questions: [q],
            currentIndex: 0,
            answers: [],
            startTime: 123,
            config: fakeConfig,
          },
        })
      );
      expect(loadProgress()?.state.questions[0].id).toBe('q-ok');
    });

    // #107 review G4：currentIndex 必須是整數，否則 questions[2.5]=undefined → 卡「載入中」。
    it('currentIndex 非整數（0.5）→ 擋下（回 null 並清掉）', () => {
      const realQ = allQuestions[0];
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 0,
          state: {
            isActive: true,
            questions: [realQ.id],
            currentIndex: 0.5,
            answers: [],
            startTime: 123,
            config: fakeConfig,
          },
        })
      );
      expect(loadProgress()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    // #107 review G6：50 題主題庫未作答的 payload 必須維持精簡，防未來不小心退回全物件。
    it('50 題主題庫未作答 payload 維持精簡（<6KB，全物件約 38KB）', () => {
      const qs = allQuestions.slice(0, 50) as unknown as QuizState['questions'];
      saveProgress(makeState({ questions: qs, currentIndex: 0, answers: [] }));
      const raw = localStorage.getItem(STORAGE_KEY)!;
      expect(raw.length).toBeLessThan(6000);
    });
  });

  // 只出官方題目（#128）的保證也要對續作成立；存檔是使用者端的資料，可能損壞或被竄改
  describe('題目來源（questionSource）', () => {
    const officialIds = allQuestions.filter((q) => q.officialExam).slice(0, 2).map((q) => q.id);
    const nonOfficialId = allQuestions.find((q) => !q.officialExam && !q.officialSample)!.id;

    function store(questionSource: unknown, questions: unknown[]): void {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 0,
          state: {
            isActive: true,
            questions,
            currentIndex: 0,
            answers: [],
            startTime: 123,
            config: { ...fakeConfig, questionSource },
          },
        })
      );
    }

    function expectAbandoned(load: typeof loadProgress = loadProgress): void {
      expect(load()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    }

    it.each([
      ['exam:115-01', { officialExam: null }],
      ['sample:114', { officialSample: null }],
    ])('存檔裡的官方標記是 null 時（%s）放棄，不會讓首頁崩潰', (source, marker) => {
      store(source, [
        { id: 'x-1', stem: 's', options: [{ key: 'A', text: 'a' }], answer: 'A', hasAnswer: true, subject: '考科1', ...marker },
      ]);
      expectAbandoned(loadResumableProgress);
    });

    for (const bad of [5, 0, true, null, ['official'], { source: 'official' }]) {
      it(`不是字串（${JSON.stringify(bad)}）→ 放棄 resume（回 null 並清掉）`, () => {
        store(bad, officialIds);
        expectAbandoned();
      });
    }

    // 官方題日後被拿掉標記時，留在進度裡的就是這種題目。這裡不放棄：resumeQuiz 只拿掉那一題（見 hooks/officialSource.test.tsx）
    it('進度裡只有部分題目屬於這個來源 → 正常載入，存檔留著', () => {
      store('official', [officialIds[0], nonOfficialId]);
      expect(loadResumableProgress()?.state.questions.map((q) => q.id)).toEqual([officialIds[0], nonOfficialId]);
      expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    });

    it('沒有一題屬於這個來源 → 沒有可續作的題目（回 null 並清掉）', () => {
      store('official', [nonOfficialId, fakeQuestions[0]]);
      expectAbandoned(loadResumableProgress);
    });

    it('只出某一場，進度裡全是別場的官方題 → 沒有可續作的題目（回 null 並清掉）', () => {
      const [newest, older] = officialSessions(allQuestions);
      const oldId = allQuestions.find((q) => q.officialExam?.session === older)!.id;
      store(`exam:${newest}`, [oldId]);
      expectAbandoned(loadResumableProgress);
    });

    it('認不得的來源 → 沒有可續作的題目（回 null 並清掉）', () => {
      store('exam', officialIds);
      expectAbandoned(loadResumableProgress);
    });

    it('屬於來源的題目都不可計分 → 沒有可續作的題目（回 null 並清掉）', () => {
      const revoked = { ...fakeQuestions[0], officialExam: { session: '115-01', subject: 'L11', question_number: 1 } };
      store('official', [nonOfficialId, revoked]);
      expectAbandoned(loadResumableProgress);
    });

    it('沒有來源而全部不可計分、或這一場已經不在進行 → 沒有可續作的題目（回 null 並清掉）', () => {
      saveProgress(makeState());
      expectAbandoned(loadResumableProgress);
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ version: 2, savedAt: 0, state: { ...makeState({ isActive: false }), questions: [nonOfficialId] } })
      );
      expectAbandoned(loadResumableProgress);
    });

    it('題目都屬於這個來源 → 正常載入，來源不變', () => {
      const [session] = officialSessions(allQuestions);
      const sessionId = allQuestions.find((q) => q.officialExam?.session === session)!.id;
      for (const [source, ids] of [
        ['official', officialIds],
        [`exam:${session}`, [sessionId]],
      ] as const) {
        store(source, [...ids]);
        expect(loadResumableProgress()?.state.config?.questionSource).toBe(source);
      }
    });

    it("'all' 與沒有這個欄位（#128 之前存下的進度）不查題目", () => {
      for (const source of ['all', undefined]) {
        store(source, [nonOfficialId]);
        expect(loadResumableProgress()?.state.questions.map((q) => q.id)).toEqual([nonOfficialId]);
      }
    });
  });

  // #107 review G2：v2 用獨立 key，避免部署期舊 v1 bundle 把新 v2 進度判為壞資料而刪除。
  describe('儲存 key 版本化（避免舊分頁誤刪）', () => {
    it('saveProgress 寫入 v2 key，不動 legacy key', () => {
      saveProgress(makeState());
      expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
      expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
    });

    it('v2 key 無資料時回退讀 legacy v1 key（部署後一次性遷移）', () => {
      localStorage.setItem(
        LEGACY_STORAGE_KEY,
        JSON.stringify({ version: 1, savedAt: 0, state: makeState({ currentIndex: 3 }) })
      );
      const loaded = loadProgress();
      expect(loaded?.version).toBe(1);
      expect(loaded?.state.currentIndex).toBe(3);
    });

    it('v2 key 優先於 legacy key', () => {
      localStorage.setItem(
        LEGACY_STORAGE_KEY,
        JSON.stringify({ version: 1, savedAt: 0, state: makeState({ currentIndex: 9 }) })
      );
      saveProgress(makeState({ currentIndex: 4 })); // 寫 v2
      expect(loadProgress()?.state.currentIndex).toBe(4);
    });

    it('clearProgress 清掉 v2 與 legacy 兩個 key', () => {
      saveProgress(makeState());
      localStorage.setItem(LEGACY_STORAGE_KEY, 'stale');
      clearProgress();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
      expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
    });
  });

  describe('clearProgress', () => {
    it('清掉既有資料', () => {
      saveProgress(makeState());
      clearProgress();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    it('無資料時 idempotent 不 throw', () => {
      expect(() => clearProgress()).not.toThrow();
    });

    // removeItem 在 quota/private mode 下可能 throw；removeStored 兩個 key 各自吞掉例外。
    it('removeItem throw 時 clearProgress 不 throw', () => {
      const ls = window.localStorage;
      const origRemove = ls.removeItem;
      ls.removeItem = () => {
        throw new Error('quota');
      };
      try {
        expect(() => clearProgress()).not.toThrow();
      } finally {
        ls.removeItem = origRemove;
      }
    });
  });

  describe('formatRelativeTime', () => {
    const NOW = 1_700_000_000_000;

    it('< 1 分鐘 → 剛才', () => {
      expect(formatRelativeTime(NOW - 30_000, NOW)).toBe('剛才');
    });

    it('1–59 分鐘', () => {
      expect(formatRelativeTime(NOW - 5 * 60_000, NOW)).toBe('5 分鐘前');
      expect(formatRelativeTime(NOW - 59 * 60_000, NOW)).toBe('59 分鐘前');
    });

    it('1–23 小時', () => {
      expect(formatRelativeTime(NOW - 3 * 60 * 60_000, NOW)).toBe('3 小時前');
    });

    it('≥ 24 小時 → N 天前', () => {
      expect(formatRelativeTime(NOW - 2 * 24 * 60 * 60_000, NOW)).toBe('2 天前');
    });

    it('未來時間（時鐘 skew）clamp 為 0', () => {
      expect(formatRelativeTime(NOW + 5000, NOW)).toBe('剛才');
    });
  });
});

describe('星號與待複習錯題的進度', () => {
  const saved = (questionSource: unknown) => {
    const q = allQuestions.find((x) => isQuestionScorable(x))!;
    return {
      version: 2,
      savedAt: 1,
      state: {
        isActive: true,
        questions: [q.id],
        currentIndex: 0,
        answers: [],
        startTime: 1,
        config: { mode: 'practice', subject: 'all', questionCount: 1, shuffleQuestions: false, showAnswerImmediately: true, questionSource },
      },
    };
  };

  // 續作得了嗎看 loadResumableProgress：認不得的字串來源，loadProgress 照樣讀出來，由這裡放棄並清掉
  for (const source of ['review:starred', 'review:wrong', 'review:both']) {
    it(`${source}：題目不在名單上也續作得了（名單本來就會變）`, () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved(source)));
      expect(loadResumableProgress()?.state.config?.questionSource).toBe(source);
      expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    });
  }

  for (const source of ['review:other', 'review:', 5]) {
    it(`認不得的來源照樣放棄：${String(source)}`, () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved(source)));
      expect(loadResumableProgress()).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });
  }
});
