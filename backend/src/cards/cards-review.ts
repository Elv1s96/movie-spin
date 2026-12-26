// Інтервальне повторення за коробками Лейтнера. Чиста логіка без БД.

const DAY_MS = 24 * 60 * 60_000;
/** Через скільки днів показати слово знову — за номером коробки. */
export const BOX_INTERVAL_DAYS = [0, 1, 3, 7, 14, 30];
export const MAX_BOX = BOX_INTERVAL_DAYS.length - 1;

export interface ReviewState {
  box: number;
  dueAt: Date;
  correct: number;
  wrong: number;
}

export interface ReviewUpdate extends ReviewState {
  lastReviewedAt: Date;
}

/**
 * Новий стан картки після відповіді.
 * - Помилка завжди повертає слово в коробку 0 — воно з'явиться знову одразу.
 * - Правильна відповідь у строк пересуває на коробку далі й відкладає показ.
 * - Правильна відповідь раніше строку (практика поза розкладом) лише рахується:
 *   слово, вгадане п'ять разів за вечір, ще не вивчене.
 */
export function nextReview(
  state: ReviewState,
  correct: boolean,
  now: Date,
): ReviewUpdate {
  if (!correct) {
    return {
      box: 0,
      dueAt: now,
      correct: state.correct,
      wrong: state.wrong + 1,
      lastReviewedAt: now,
    };
  }
  const early = state.dueAt.getTime() > now.getTime();
  if (early) {
    return {
      box: state.box,
      dueAt: state.dueAt,
      correct: state.correct + 1,
      wrong: state.wrong,
      lastReviewedAt: now,
    };
  }
  const box = Math.min(MAX_BOX, Math.max(0, state.box) + 1);
  return {
    box,
    dueAt: new Date(now.getTime() + BOX_INTERVAL_DAYS[box] * DAY_MS),
    correct: state.correct + 1,
    wrong: state.wrong,
    lastReviewedAt: now,
  };
}
