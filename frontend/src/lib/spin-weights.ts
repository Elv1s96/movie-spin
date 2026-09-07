// Режим спіна. У 'winner' стрілка вказує на переможця, у 'elimination' — на
// того, хто вилітає з колеса.
export type SpinMode = 'winner' | 'elimination'

/**
 * Ефективні ваги — шанс, що стрілка вкаже саме на цю позицію.
 *
 * Вага, яку задає користувач, завжди означає одне: «наскільки я хочу, щоб це
 * виграло». Тому в режимі 'winner' сектор пропорційний вазі, а в 'elimination'
 * — оберненій вазі (1/вага): у кого вага вдвічі більша, той вилітає вдвічі
 * рідше і має вдвічі тонший сектор.
 *
 * Крайні випадки:
 *  - вага ≤ 0 → нуль шансів виграти: у 'winner' не випадає ніколи, у
 *    'elimination' (1/0 = ∞) вилітає першим, тобто забирає все колесо
 *  - усі ваги нульові → рівні шанси в обох режимах.
 *
 * Дзеркало цієї функції живе у backend/src/wheels/spin-weights.ts — сектори на
 * фронті й вибір переможця на беку мають рахуватись однаково, інакше стрілка
 * зупиниться не на тому секторі.
 */
export function effectiveWeights(weights: number[], mode: SpinMode): number[] {
  const w = weights.map((x) => (x > 0 ? x : 0))
  const total = w.reduce((s, x) => s + x, 0)
  if (total <= 0) return w.map(() => 1)
  if (mode !== 'elimination') return w
  const zeros = w.filter((x) => x === 0).length
  if (zeros) return w.map((x) => (x === 0 ? 1 : 0))
  return w.map((x) => 1 / x)
}
