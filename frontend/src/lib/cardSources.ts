// Звідки автозаповнення бере кожне поле картки. Вибір спільний для форми нового
// слова й вікна редагування і запам'ятовується в localStorage.
import { reactive, watch } from 'vue'

export type Source = 'manual' | 'gemini' | 'dictionary'
export type SourceField = 'translation' | 'definition' | 'definitionTranslation'

export interface Sources {
  translation: Source
  definition: Source
  definitionTranslation: Source
  /** Скільки значень підібрати, коли визначення пише Gemini або словник (1–3). */
  count: number
}

export const SOURCES_KEY = 'spin_cards_sources'

export function loadSources(raw: string | null): Sources {
  const base: Sources = { translation: 'gemini', definition: 'gemini', definitionTranslation: 'gemini', count: 1 }
  try {
    const saved = JSON.parse(raw ?? '{}') as Partial<Sources>
    if (saved.translation === 'manual' || saved.translation === 'gemini') base.translation = saved.translation
    if (saved.definition === 'manual' || saved.definition === 'gemini' || saved.definition === 'dictionary') {
      base.definition = saved.definition
    }
    if (saved.definitionTranslation === 'manual' || saved.definitionTranslation === 'gemini') {
      base.definitionTranslation = saved.definitionTranslation
    }
    if (typeof saved.count === 'number' && saved.count >= 1 && saved.count <= 3) base.count = saved.count
  } catch {
    // Зіпсований запис у localStorage — беремо типові налаштування.
  }
  return base
}

/** Один на застосунок: обидві форми бачать той самий вибір. */
export const sources = reactive<Sources>(loadSources(localStorage.getItem(SOURCES_KEY)))
watch(sources, (v) => localStorage.setItem(SOURCES_KEY, JSON.stringify(v)), { deep: true })
