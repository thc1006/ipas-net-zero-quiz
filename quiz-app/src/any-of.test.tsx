// 官方公告任一個都給分的題目（答案欄印「B或D」）：判分、揭曉、結果頁、相似題、續作。
// 這種題目沒有 answer，只有 acceptedAnswers；每個讀答案的地方都在這裡走一次
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { BankSimilarQuestionItem } from './components/BankSimilarQuestionItem/BankSimilarQuestionItem';
import { QuestionCard } from './components/QuestionCard/QuestionCard';
import { pickEvidence, withOfficialAnswer } from './data/questions';
import { useQuiz } from './hooks/useQuiz';
import { QuizPage } from './pages/QuizPage';
import { ResultPage } from './pages/ResultPage';
import type { AnswerRecord, QuizQuestion, QuizResult, UniqueQuestion } from './types/quiz';
import { installRealLocalStorage } from './utils/__fixtures__/real-local-storage';
import { acceptedKeys, formatKeys, recordedKey, runtimeKey, sameKeys } from './utils/answer-key';
import { loadStats } from './utils/question-stats-storage';
import { getReviewSnapshot, wrongEntry } from './utils/review-storage';
import { isQuestionScorable } from './utils/scorable';

const question: QuizQuestion = {
  id: 'fx-any-of',
  stem: '任一個都給分的測試題',
  options: [
    { key: 'A', text: '甲選項' },
    { key: 'B', text: '乙選項' },
    { key: 'C', text: '丙選項' },
    { key: 'D', text: '丁選項' },
  ],
  acceptedAnswers: ['B', 'D'],
  subject: '考科1',
  sourceType: 'unique',
  year: 2026,
  hasAnswer: true,
};

const record = (selected: string, over: Partial<{ isCorrect: boolean }> = {}): AnswerRecord => ({
  questionId: question.id,
  selectedAnswer: selected,
  acceptedAnswers: ['B', 'D'],
  isCorrect: selected === 'B' || selected === 'D',
  timeSpent: 1,
  timestamp: 1,
  ...over,
});

installRealLocalStorage();

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** 打勾的選項（圖示名稱）。單一答案叫「正確答案」，任一個都給分叫「給分答案」 */
const marked = (testid: string, name: string) =>
  within(screen.getByTestId(testid)).queryByLabelText(name) !== null;

describe('答案欄位的讀法', () => {
  it('兩種寫法、三種形狀都讀得到；沒有答案是空陣列', () => {
    expect(acceptedKeys({ answer: 'A' })).toEqual(['A']);
    expect(acceptedKeys({ correctAnswer: 'C' })).toEqual(['C']);
    expect(acceptedKeys({ accepted_answers: ['B', 'D'] })).toEqual(['B', 'D']);
    expect(acceptedKeys({ acceptedAnswers: ['B', 'D'] })).toEqual(['B', 'D']);
    expect(acceptedKeys({ answer: null })).toEqual([]);
    expect(acceptedKeys({})).toEqual([]);
    // 續作的進度可能被改壞
    expect(acceptedKeys({ acceptedAnswers: 'BD' as unknown as string[] })).toEqual([]);
    expect(formatKeys({ accepted_answers: ['B', 'D'] })).toBe('B 或 D');
  });

  it('轉成執行期與作答紀錄時，只帶其中一種欄位', () => {
    expect(runtimeKey({ accepted_answers: ['B', 'D'] })).toEqual({ acceptedAnswers: ['B', 'D'] });
    expect(runtimeKey({ answer: 'A' })).toEqual({ answer: 'A' });
    expect(recordedKey(question)).toEqual({ acceptedAnswers: ['B', 'D'] });
    expect(recordedKey({ answer: 'A' })).toEqual({ correctAnswer: 'A' });
    expect(sameKeys(record('B'), question)).toBe(true);
    expect(sameKeys({ correctAnswer: 'B' }, question)).toBe(false);
  });

  it('可以計分', () => {
    expect(isQuestionScorable(question)).toBe(true);
  });

  it('答案依據取支持任一個給分選項的引文，官方答案寫出兩個', () => {
    const url = 'https://www.ipas.org.tw/q.pdf';
    const raw = {
      item_id: 'x',
      source: { url },
      official_exam: { session: '115-03', exam_date: '2026-11-07', subject: 'L11', question_number: 13 },
      accepted_answers: ['B', 'D'],
      metadata: {
        evidence: [
          { url: 'https://example.org/a', quote: '支持丙選項的引文一二三四', supports_option: 'C' },
          { url, quote: '支持丁選項的官方引文一二三四', supports_option: 'D' },
        ],
      },
    } as unknown as UniqueQuestion;
    const picked = pickEvidence(raw);
    expect(picked?.quote).toBe('支持丁選項的官方引文一二三四');
    expect(withOfficialAnswer(raw, picked)?.official?.answer).toBe('B 或 D');
  });
});

describe('題目卡', () => {
  const card = (selected: string) =>
    render(
      <QuestionCard question={question} questionNumber={1} selectedAnswer={selected} showAnswer onSelectAnswer={vi.fn()} />
    );

  it.each([
    ['B', 'D'],
    ['D', 'B'],
  ])('選 %s 算對：兩個都打勾，另一個（%s）標「也給分」', (picked, other) => {
    card(picked);
    expect(marked('option-B', '給分答案') && marked('option-D', '給分答案')).toBe(true);
    expect(screen.queryByLabelText('錯誤')).toBeNull();
    expect(screen.getByTestId(`option-${other}`)).toHaveTextContent('也給分');
    expect(screen.getByTestId(`option-${picked}`)).not.toHaveTextContent('也給分');
    expect(screen.getByText('本題官方公告的答案是「B 或 D」，選任一個都算答對。')).toBeInTheDocument();
  });

  it('選 A 算錯：A 打叉、兩個給分選項打勾，不標「也給分」', () => {
    card('A');
    expect(marked('option-A', '錯誤')).toBe(true);
    expect(marked('option-B', '給分答案') && marked('option-D', '給分答案')).toBe(true);
    expect(screen.queryByText('也給分')).toBeNull();
  });
});

describe('題庫相似題', () => {
  it.each(['B', 'D'])('選 %s 答對了，寫出兩個給分答案', (picked) => {
    render(<ul><BankSimilarQuestionItem question={question} index={1} /></ul>);
    fireEvent.click(within(screen.getByTestId(`bank-similar-option-${picked}`)).getByRole('radio'));
    const reveal = screen.getByTestId('bank-similar-reveal');
    expect(reveal).toHaveTextContent('給分答案：B 或 D');
    expect(reveal).toHaveTextContent('答對了');
    expect(marked('bank-similar-option-B', '給分答案') && marked('bank-similar-option-D', '給分答案')).toBe(true);
  });

  it('選 C 答錯', () => {
    render(<ul><BankSimilarQuestionItem question={question} index={1} /></ul>);
    fireEvent.click(within(screen.getByTestId('bank-similar-option-C')).getByRole('radio'));
    expect(screen.getByTestId('bank-similar-reveal')).toHaveTextContent('您選擇了 C');
  });
});

describe('結果頁的錯題卡', () => {
  it('兩個給分選項都打勾，寫「給分答案：B 或 D」', () => {
    const result = {
      config: { mode: 'practice', subject: 'all', questionCount: 1, shuffleQuestions: false, showAnswerImmediately: true },
      startTime: 1,
      endTime: 2,
      totalTime: 1,
      answers: [record('A')],
      questions: [question],
      score: 0,
      totalAnswerable: 1,
      correctCount: 0,
      wrongCount: 1,
      skippedCount: 0,
    } as QuizResult;
    const { container } = render(<ResultPage result={result} onGoHome={() => {}} onRetry={() => {}} />);
    const card = container.querySelector<HTMLElement>('.wrong-item')!;
    expect(within(card).getAllByLabelText('給分答案')).toHaveLength(2);
    expect(card.querySelector('.correct-answer')).toHaveTextContent('給分答案：B 或 D');
  });
});

describe('作答與續作', () => {
  const resumeWith = (answers: AnswerRecord[]) => {
    localStorage.setItem(
      'ipas-quiz-in-progress-v2',
      JSON.stringify({
        version: 2,
        savedAt: Date.now(),
        state: {
          isActive: true,
          config: { mode: 'practice', subject: 'all', questionCount: 1, shuffleQuestions: false, showAnswerImmediately: true },
          questions: [question],
          currentIndex: 0,
          answers,
          startTime: 1,
        },
      })
    );
    const hook = renderHook(() => useQuiz());
    act(() => {
      expect(hook.result.current.resumeQuiz()).toBe(true);
    });
    return hook.result;
  };

  it.each([
    ['B', true, '答對了，本題 B 或 D 均給分'],
    ['D', true, '答對了，本題 B 或 D 均給分'],
    ['A', false, '答錯了，給分答案是 B 或 D'],
  ])('選 %s：isCorrect=%s，紀錄帶給分清單，報讀念出兩個', (picked, correct, spoken) => {
    const result = resumeWith([]);
    const page = () => <QuizPage quiz={result.current} onFinish={() => {}} onAbort={() => {}} />;
    const view = render(page());
    fireEvent.click(within(screen.getByTestId(`option-${picked}`)).getByRole('radio'));
    view.rerender(page());
    expect(screen.getAllByRole('status').map((el) => el.textContent)).toContain(spoken);
    const saved = result.current.currentAnswer!;
    expect(saved.isCorrect).toBe(correct);
    expect(saved).toMatchObject({ acceptedAnswers: ['B', 'D'] });
    expect(saved).not.toHaveProperty('correctAnswer');
  });

  it.each([
    ['B', 1, 0],
    ['D', 1, 0],
    ['C', 0, 1],
  ])('選 %s 後結算：答對 %i 題、答錯 %i 題，作答統計與待複習跟著走', (picked, correct, wrong) => {
    const result = resumeWith([record(picked)]);
    let final: QuizResult | null = null;
    act(() => {
      final = result.current.finishQuiz();
    });
    expect(final).toMatchObject({ correctCount: correct, wrongCount: wrong, totalAnswerable: 1, score: correct * 100 });
    expect(loadStats()[question.id]).toMatchObject({ attempts: 1, correct });
    expect(Boolean(wrongEntry(getReviewSnapshot(), question.id))).toBe(wrong === 1);
  });

  it('存下的紀錄續作時還在；當時只認 B 的舊紀錄丟掉重答', () => {
    expect(resumeWith([record('D')]).current.currentAnswer?.selectedAnswer).toBe('D');
    localStorage.clear();
    const old = { questionId: question.id, selectedAnswer: 'B', correctAnswer: 'B', isCorrect: true, timeSpent: 1, timestamp: 1 };
    expect(resumeWith([old]).current.currentAnswer).toBeFalsy();
  });
});
