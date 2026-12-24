// 測驗邏輯 Hook 測試
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useQuiz, defaultConfig } from './useQuiz';
import type { QuizConfig } from '../types/quiz';
import { allQuestions } from '../data/questions';
import dataset from '../data/integrated_dataset.json';
import { __setPracticePoolForTesting } from '../utils/practice-pool';
import { buildFixturePool } from '../utils/__fixtures__/practice-pool-fixture';
import { acceptedKeys, recordedKey } from '../utils/answer-key';

describe('useQuiz Hook', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  describe('初始狀態', () => {
    it('初始時測驗應為非進行中', () => {
      const { result } = renderHook(() => useQuiz());
      expect(result.current.isActive).toBe(false);
    });

    it('初始時應無目前題目', () => {
      const { result } = renderHook(() => useQuiz());
      expect(result.current.currentQuestion).toBeNull();
    });

    it('初始時進度應為 0', () => {
      const { result } = renderHook(() => useQuiz());
      expect(result.current.progress.current).toBe(1);
      expect(result.current.progress.total).toBe(0);
    });
  });

  describe('startQuiz', () => {
    it('開始測驗後狀態應為進行中', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz(defaultConfig);
      });

      expect(result.current.isActive).toBe(true);
    });

    it('應載入指定數量的題目', () => {
      const { result } = renderHook(() => useQuiz());
      const config: QuizConfig = { ...defaultConfig, questionCount: 10 };

      act(() => {
        result.current.startQuiz(config);
      });

      expect(result.current.questions.length).toBe(10);
    });

    it('應有目前題目', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz(defaultConfig);
      });

      expect(result.current.currentQuestion).not.toBeNull();
    });

    it('限定考科時應只載入該考科題目', () => {
      const { result } = renderHook(() => useQuiz());
      const config: QuizConfig = {
        ...defaultConfig,
        subject: '考科1',
        questionCount: 10,
      };

      act(() => {
        result.current.startQuiz(config);
      });

      result.current.questions.forEach((q) => {
        expect(q.subject).toBe('考科1');
      });
    });
  });

  describe('submitAnswer', () => {
    it('提交答案後應記錄到 answers', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 5 });
      });

      act(() => {
        result.current.submitAnswer('A');
      });

      expect(result.current.currentAnswer).not.toBeNull();
      expect(result.current.currentAnswer?.selectedAnswer).toBe('A');
    });

    it('答案紀錄應包含時間資訊', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 5 });
      });

      // 模擬經過 1 秒
      vi.advanceTimersByTime(1000);

      act(() => {
        result.current.submitAnswer('B');
      });

      expect(result.current.currentAnswer?.timeSpent).toBeGreaterThanOrEqual(
        1000
      );
    });

    // === Regression: GH issue #59 — 回到上一題重新作答時不可重複新增紀錄 ===
    it('重新作答同一題應覆蓋舊紀錄、不應追加（GH #59）', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3, shuffleQuestions: false });
      });

      // 第 1 題答 A → 下一題答 B → 回上一題改答 C
      act(() => { result.current.submitAnswer('A'); });
      act(() => { result.current.nextQuestion(); });
      act(() => { result.current.submitAnswer('B'); });
      act(() => { result.current.prevQuestion(); });
      act(() => { result.current.submitAnswer('C'); });

      // useQuiz 不直接公開 answers — 透過 progress.answered 與 finishQuiz() 驗證
      expect(result.current.progress.answered).toBe(2);

      let quizResult: ReturnType<typeof result.current.finishQuiz> = null;
      act(() => {
        quizResult = result.current.finishQuiz();
      });
      expect(quizResult!.answers).toHaveLength(2);

      // 第 1 題保留最新的 C
      const q1Record = quizResult!.answers.find(
        (a) => a.selectedAnswer === 'C'
      );
      expect(q1Record).toBeDefined();
      // 「A」紀錄應已被 C 覆蓋、不存在於最終結果
      expect(quizResult!.answers.some((a) => a.selectedAnswer === 'A')).toBe(false);
    });

    it('currentAnswer 在重新作答後應反映最新選擇而非首次選擇（GH #59）', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3, shuffleQuestions: false });
      });

      // 第 1 題答 A
      act(() => { result.current.submitAnswer('A'); });
      expect(result.current.currentAnswer?.selectedAnswer).toBe('A');

      // 移到 Q2 再回 Q1，改答 'C'
      act(() => { result.current.nextQuestion(); });
      act(() => { result.current.prevQuestion(); });
      act(() => { result.current.submitAnswer('C'); });

      // currentAnswer 應顯示 'C'（最新），而非 'A'（首次）。修法前 .find() 會回第一個 match → 'A'
      expect(result.current.currentAnswer?.selectedAnswer).toBe('C');
    });

    it('finishQuiz 在重新作答後計分不應重複計算（GH #59）', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3, shuffleQuestions: false });
      });

      // 三題都先答錯（用一個不可能對的字串），再回去把第 1 題改成正解
      act(() => { result.current.submitAnswer('Z'); });
      act(() => { result.current.nextQuestion(); });
      act(() => { result.current.submitAnswer('Z'); });
      act(() => { result.current.nextQuestion(); });
      act(() => { result.current.submitAnswer('Z'); });

      // 回第 1 題，改答正解
      act(() => { result.current.goToQuestion(0); });
      const correctAnswer = acceptedKeys(result.current.currentQuestion!)[0];
      if (correctAnswer == null) return; // 該題無答案則略過此 assertion
      act(() => { result.current.submitAnswer(correctAnswer); });

      let quizResult: ReturnType<typeof result.current.finishQuiz> = null;
      act(() => {
        quizResult = result.current.finishQuiz();
      });

      // 重點：3 題測驗作答 4 次（其中 1 題被覆蓋），最終 answers 應為 3 筆
      expect(quizResult!.answers).toHaveLength(3);
      // skippedCount 不應為負（修法前的 questions.length - answers.length 會算成負數）
      expect(quizResult!.skippedCount).toBeGreaterThanOrEqual(0);
    });
  });

  describe('nextQuestion / prevQuestion', () => {
    it('nextQuestion 應移動到下一題', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 5 });
      });

      const firstQuestionId = result.current.currentQuestion?.id;

      act(() => {
        result.current.nextQuestion();
      });

      expect(result.current.currentIndex).toBe(1);
      expect(result.current.currentQuestion?.id).not.toBe(firstQuestionId);
    });

    it('最後一題時 nextQuestion 不應移動', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 2 });
      });

      act(() => {
        result.current.nextQuestion();
      });

      expect(result.current.currentIndex).toBe(1);
      expect(result.current.isLastQuestion).toBe(true);

      act(() => {
        result.current.nextQuestion();
      });

      expect(result.current.currentIndex).toBe(1);
    });

    it('prevQuestion 應移動到上一題', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 5 });
      });

      act(() => {
        result.current.nextQuestion();
        result.current.nextQuestion();
      });

      expect(result.current.currentIndex).toBe(2);

      act(() => {
        result.current.prevQuestion();
      });

      expect(result.current.currentIndex).toBe(1);
    });

    it('第一題時 prevQuestion 不應移動', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 5 });
      });

      expect(result.current.isFirstQuestion).toBe(true);

      act(() => {
        result.current.prevQuestion();
      });

      expect(result.current.currentIndex).toBe(0);
    });
  });

  describe('goToQuestion', () => {
    it('應能跳到指定題目', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 10 });
      });

      act(() => {
        result.current.goToQuestion(5);
      });

      expect(result.current.currentIndex).toBe(5);
    });

    it('無效索引時不應移動', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 5 });
      });

      act(() => {
        result.current.goToQuestion(100);
      });

      expect(result.current.currentIndex).toBe(0);

      act(() => {
        result.current.goToQuestion(-1);
      });

      expect(result.current.currentIndex).toBe(0);
    });
  });

  describe('finishQuiz', () => {
    it('應回傳測驗結果', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3 });
      });

      // 注意：必須拆成獨立 act() — 同一個 act 內的多次呼叫會共享 stale closure，
      // 兩次 submitAnswer 都會打到 questions[0]（currentIndex 還沒 flush）。
      act(() => { result.current.submitAnswer('A'); });
      act(() => { result.current.nextQuestion(); });
      act(() => { result.current.submitAnswer('B'); });

      let quizResult: ReturnType<typeof result.current.finishQuiz> = null;
      act(() => {
        quizResult = result.current.finishQuiz();
      });

      expect(quizResult).not.toBeNull();
      expect(quizResult!.answers.length).toBe(2);
      expect(quizResult!.config).toBeDefined();
    });

    it('結束後測驗狀態應重置', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3 });
      });

      act(() => {
        result.current.finishQuiz();
      });

      expect(result.current.isActive).toBe(false);
      expect(result.current.questions.length).toBe(0);
    });
  });

  describe('resetQuiz', () => {
    it('應重置所有狀態', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 5 });
        result.current.submitAnswer('A');
        result.current.nextQuestion();
      });

      act(() => {
        result.current.resetQuiz();
      });

      expect(result.current.isActive).toBe(false);
      expect(result.current.questions.length).toBe(0);
      expect(result.current.currentIndex).toBe(0);
    });
  });

  describe('progress', () => {
    it('進度應正確計算', () => {
      const { result } = renderHook(() => useQuiz());

      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 10 });
      });

      expect(result.current.progress.current).toBe(1);
      expect(result.current.progress.total).toBe(10);
      expect(result.current.progress.percentage).toBe(10);

      act(() => {
        result.current.nextQuestion();
      });

      expect(result.current.progress.current).toBe(2);
      expect(result.current.progress.percentage).toBe(20);
    });
  });

  // === resumeQuiz（Refs #71）===
  // 此區需要真實 localStorage 行為（test-setup mock 會讓 getItem 回 undefined）
  describe('resumeQuiz', () => {
    const STORAGE_KEY = 'ipas-quiz-in-progress-v2';

    beforeEach(() => {
      // 同 quiz-progress-storage.test.ts 的 real localStorage 安裝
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
    });

    // 練習池是非同步載入：等它的時候使用者可能走開了，回來的結果不能蓋掉現在的畫面
    describe('等練習池時使用者走開', () => {
      const saveThreeQuestions = () =>
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            version: 2,
            savedAt: 1,
            state: {
              isActive: true,
              questions: ['gist-1', 'gist-2', 'gist-3'],
              currentIndex: 0,
              answers: [],
              startTime: 1,
              config: defaultConfig,
            },
          })
        );
      const poolConfig = { ...defaultConfig, includePracticePool: true };

      beforeEach(() => __setPracticePoolForTesting(buildFixturePool()));

      it('按了繼續測驗：續作的那一場不被換掉，回傳 false', async () => {
        saveThreeQuestions();
        const { result } = renderHook(() => useQuiz());
        let pending: Promise<boolean> = Promise.resolve(true);

        act(() => {
          pending = result.current.startQuizWithPool(poolConfig);
          result.current.resumeQuiz();
        });

        await act(async () => {
          expect(await pending).toBe(false);
        });
        expect(result.current.questions.map((q) => q.id)).toEqual(['gist-1', 'gist-2', 'gist-3']);
      });

      it('開了別的一場（沒有練習池）：不被換掉', async () => {
        const { result } = renderHook(() => useQuiz());
        let pending: Promise<boolean> = Promise.resolve(true);

        act(() => {
          pending = result.current.startQuizWithPool(poolConfig);
          result.current.startQuiz({ ...defaultConfig, questionCount: 3 });
        });

        await act(async () => {
          expect(await pending).toBe(false);
        });
        expect(result.current.questions).toHaveLength(3);
      });

      it('cancelPendingStart 之後載入完成：不開始', async () => {
        const { result } = renderHook(() => useQuiz());
        let pending: Promise<boolean> = Promise.resolve(true);

        act(() => {
          pending = result.current.startQuizWithPool(poolConfig);
          result.current.cancelPendingStart();
        });

        await act(async () => {
          expect(await pending).toBe(false);
        });
        expect(result.current.isActive).toBe(false);
      });

      it('連按兩次開始：只有最後一次算數', async () => {
        const { result } = renderHook(() => useQuiz());
        let first: Promise<boolean> = Promise.resolve(true);
        let second: Promise<boolean> = Promise.resolve(false);

        act(() => {
          first = result.current.startQuizWithPool(poolConfig);
          second = result.current.startQuizWithPool({ ...poolConfig, questionCount: 3 });
        });

        await act(async () => {
          expect(await first).toBe(false);
          expect(await second).toBe(true);
        });
        expect(result.current.questions).toHaveLength(3);
      });

      it('沒有走開：照常開始', async () => {
        const { result } = renderHook(() => useQuiz());

        await act(async () => {
          expect(await result.current.startQuizWithPool({ ...poolConfig, questionCount: 3 })).toBe(true);
        });
        expect(result.current.questions).toHaveLength(3);
      });
    });

    it('localStorage 無進度時 resumeQuiz 回 false、不改 state', () => {
      const { result } = renderHook(() => useQuiz());
      let returned = true;
      act(() => {
        returned = result.current.resumeQuiz();
      });
      expect(returned).toBe(false);
      expect(result.current.isActive).toBe(false);
    });

    it('localStorage 有合法進度時 resumeQuiz 還原 state、回 true', () => {
      // 先以 startQuiz 建立 state（會自動寫入 localStorage via useEffect）
      const { result, unmount } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 5 });
      });
      act(() => {
        result.current.submitAnswer('A');
      });
      act(() => {
        result.current.nextQuestion();
      });
      const expectedIndex = result.current.currentIndex;
      const expectedQuestionCount = result.current.questions.length;

      // unmount 模擬 reload；新 hook 進來後 localStorage 仍有資料
      unmount();
      const fresh = renderHook(() => useQuiz());
      expect(fresh.result.current.isActive).toBe(false); // 初始未 active

      let returned = false;
      act(() => {
        returned = fresh.result.current.resumeQuiz();
      });
      expect(returned).toBe(true);
      expect(fresh.result.current.isActive).toBe(true);
      expect(fresh.result.current.currentIndex).toBe(expectedIndex);
      expect(fresh.result.current.questions.length).toBe(expectedQuestionCount);
    });

    it('題目改過 id：舊進度照常續作，已答的那一題還是已答（#150）', () => {
      const renamed = (dataset.our_unique_items as { item_id: string; metadata?: { renamed_from?: { item_id: string } } }[]).find(
        (q) => q.metadata?.renamed_from
      )!;
      const oldId = renamed.metadata!.renamed_from!.item_id;
      const current = allQuestions.find((q) => q.id === renamed.item_id)!;
      const next = allQuestions.find((q) => q.hasAnswer && q.id !== current.id)!;
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 1,
          state: {
            isActive: true,
            questions: [oldId, next.id],
            currentIndex: 0,
            answers: [
              {
                questionId: oldId,
                selectedAnswer: acceptedKeys(current)[0],
                ...recordedKey(current),
                isCorrect: true,
                timeSpent: 1,
                timestamp: 1,
                sourceCategory: 'main_bank',
              },
            ],
            startTime: 1,
            config: defaultConfig,
          },
        })
      );
      const { result } = renderHook(() => useQuiz());

      act(() => {
        expect(result.current.resumeQuiz()).toBe(true);
      });

      expect(result.current.currentQuestion?.id).toBe(current.id);
      expect(result.current.currentAnswer?.selectedAnswer).toBe(acceptedKeys(current)[0]);
      expect(result.current.progress.answered).toBe(1);
    });

    // 主題庫題在 localStorage 裡存的是 id，續作時會用現行題庫重建；練習池題存的是
    // 整包物件 —— 而那些物件是**存檔當下那版 adapter** 的產物。修好 adapter 之後，
    // 跨版本續作的那一場仍然帶著舊資料：解析是空的、subject 被冒充成考科二。
    it('續作時練習池題會用現行池資料補回解析與考科（舊快照不會一直帶著舊 bug）', async () => {
      __setPracticePoolForTesting(buildFixturePool());
      const staleQuestion = {
        id: 'fixture-1',
        stem: 'Fixture 題目 1：請選擇正確答案',
        options: [
          { key: 'A', text: '選 A' },
          { key: 'B', text: '選 B' },
          { key: 'C', text: '選 C' },
          { key: 'D', text: '選 D' },
        ],
        answer: 'A',
        // 存檔當下 adapter 的產物：解析被丟掉，subject 被 fallback 成考科二
        explanation: null,
        subject: '考科2',
        sourceType: 'practice_pool',
        hasAnswer: true,
      };
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          savedAt: 1,
          state: {
            questions: [staleQuestion],
            currentIndex: 0,
            answers: [],
            isActive: true,
            startTime: 1,
            config: defaultConfig,
          },
        })
      );

      const { result } = renderHook(() => useQuiz());
      act(() => {
        expect(result.current.resumeQuiz()).toBe(true);
      });
      // 續作本身是同步的：先照舊快照顯示，不讓載入池阻擋使用者
      expect(result.current.questions[0].explanation).toBeNull();

      // 池載入完成後補上顯示欄位
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(result.current.questions[0].explanation).toBe('fixture explanation');
      expect(result.current.questions[0].subject).toBe('考科1');
      // 計分相關欄位不得被動到（動了會與 answers 記錄的 correctAnswer 分裂）
      expect(acceptedKeys(result.current.questions[0])).toEqual(['A']);
      expect(result.current.questions[0].stem).toBe(staleQuestion.stem);
      __setPracticePoolForTesting(null);
    });

    it('localStorage 有壞掉資料時 resumeQuiz 回 false', () => {
      window.localStorage.setItem(STORAGE_KEY, 'not-json');
      const { result } = renderHook(() => useQuiz());
      let returned = true;
      act(() => {
        returned = result.current.resumeQuiz();
      });
      expect(returned).toBe(false);
      expect(result.current.isActive).toBe(false);
    });

    it('finishQuiz 後 localStorage 被清，後續 resumeQuiz 回 false', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3 });
      });
      act(() => {
        result.current.submitAnswer('A');
      });
      act(() => {
        result.current.finishQuiz();
      });
      // localStorage 已被 clearProgress 清掉
      expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();

      let returned = true;
      act(() => {
        returned = result.current.resumeQuiz();
      });
      expect(returned).toBe(false);
    });

    it('resetQuiz 後 localStorage 被清，後續 resumeQuiz 回 false', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3 });
      });
      act(() => {
        result.current.resetQuiz();
      });
      expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();

      let returned = true;
      act(() => {
        returned = result.current.resumeQuiz();
      });
      expect(returned).toBe(false);
    });

    // softReset：abort flow 用 — in-memory state 歸零但保留 localStorage
    it('softReset 重置 state 但**保留** localStorage 進度（abort flow）', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3 });
      });
      act(() => {
        result.current.submitAnswer('A');
      });
      // 確認 localStorage 已寫入
      expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull();

      act(() => {
        result.current.softReset();
      });

      // in-memory state 歸零
      expect(result.current.isActive).toBe(false);
      expect(result.current.questions.length).toBe(0);
      // localStorage **保留**（vs resetQuiz 會清）
      expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull();

      // softReset 後仍可 resume（localStorage 還在）
      let returned = false;
      act(() => {
        returned = result.current.resumeQuiz();
      });
      expect(returned).toBe(true);
      expect(result.current.isActive).toBe(true);
    });
  });

  // === per-question stats（Refs #64） ===
  // finishQuiz 寫入 question-stats；softReset / resetQuiz 不寫
  describe('per-question stats', () => {
    const STATS_KEY = 'ipas-question-stats';

    beforeEach(() => {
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
    });

    function readStats(): Record<string, { attempts: number; correct: number; lastTriedAt: number }> {
      const raw = window.localStorage.getItem(STATS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as { items: Record<string, { attempts: number; correct: number; lastTriedAt: number }> };
      return parsed.items;
    }

    it('finishQuiz 後寫入 attempts + correct', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3, shuffleQuestions: false });
      });

      const q1 = result.current.currentQuestion;
      act(() => { result.current.submitAnswer((q1 && acceptedKeys(q1)[0]) ?? 'Z'); });
      act(() => { result.current.nextQuestion(); });
      const q2 = result.current.currentQuestion;
      act(() => { result.current.submitAnswer('Z'); }); // 故意錯
      act(() => { result.current.finishQuiz(); });

      const stats = readStats();
      // q1 答對：attempts=1, correct=1（僅當該題有標準答案）
      if (q1 && acceptedKeys(q1).length > 0) {
        expect(stats[q1.id]?.attempts).toBe(1);
        expect(stats[q1.id]?.correct).toBe(1);
      }
      // q2 答錯：attempts=1, correct=0（僅當該題有標準答案）
      if (q2 && acceptedKeys(q2).length > 0) {
        expect(stats[q2.id]?.attempts).toBe(1);
        expect(stats[q2.id]?.correct).toBe(0);
      }
    });

    it('跳過的題目（沒呼叫 submitAnswer）不寫 stats', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3, shuffleQuestions: false });
      });

      const q1 = result.current.currentQuestion;
      // 只答 q1，q2 q3 跳過
      act(() => { result.current.submitAnswer((q1 && acceptedKeys(q1)[0]) ?? 'Z'); });
      act(() => { result.current.finishQuiz(); });

      const stats = readStats();
      // q1 之外不應有其他項目（cap 1 個）
      const keys = Object.keys(stats);
      expect(keys.length).toBeLessThanOrEqual(1);
    });

    it('同一題在同一 quiz 內被覆寫（GH #59）只算 1 次 attempt', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3, shuffleQuestions: false });
      });
      const q1 = result.current.currentQuestion;
      if (!q1 || acceptedKeys(q1).length === 0) return; // 該題無標準答案則略過

      // 同題答 3 次（最後留 q1.answer）
      act(() => { result.current.submitAnswer('Z'); });
      act(() => { result.current.submitAnswer('Y'); });
      act(() => { result.current.submitAnswer(acceptedKeys(q1)[0]); });
      act(() => { result.current.finishQuiz(); });

      const stats = readStats();
      expect(stats[q1.id]?.attempts).toBe(1);
      expect(stats[q1.id]?.correct).toBe(1);
    });

    it('跨 quiz session attempts 累計', () => {
      const { result } = renderHook(() => useQuiz());

      // 第一輪
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 1, shuffleQuestions: false });
      });
      const q1 = result.current.currentQuestion;
      if (!q1 || acceptedKeys(q1).length === 0) return;
      act(() => { result.current.submitAnswer(acceptedKeys(q1)[0]); });
      act(() => { result.current.finishQuiz(); });

      // 第二輪同題（shuffleQuestions=false 順序穩定）
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 1, shuffleQuestions: false });
      });
      act(() => { result.current.submitAnswer('Z'); }); // 故意錯
      act(() => { result.current.finishQuiz(); });

      const stats = readStats();
      expect(stats[q1.id]?.attempts).toBe(2);
      expect(stats[q1.id]?.correct).toBe(1);
    });

    it('resetQuiz 不寫 stats', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3, shuffleQuestions: false });
      });
      const q1 = result.current.currentQuestion;
      act(() => { result.current.submitAnswer((q1 && acceptedKeys(q1)[0]) ?? 'Z'); });
      act(() => { result.current.resetQuiz(); });

      expect(window.localStorage.getItem(STATS_KEY)).toBeNull();
    });

    it('softReset（abort）不寫 stats', () => {
      const { result } = renderHook(() => useQuiz());
      act(() => {
        result.current.startQuiz({ ...defaultConfig, questionCount: 3, shuffleQuestions: false });
      });
      const q1 = result.current.currentQuestion;
      act(() => { result.current.submitAnswer((q1 && acceptedKeys(q1)[0]) ?? 'Z'); });
      act(() => { result.current.softReset(); });

      expect(window.localStorage.getItem(STATS_KEY)).toBeNull();
    });
  });
});
