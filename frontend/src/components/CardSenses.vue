<script setup lang="ts">
// Список значень слова: переклад, визначення англійською і його переклад.
// Показується в розгорнутому рядку пулу й на картці гри. Коли значення одне,
// номер не малюємо.
import type { CardMeaning } from '../lib/cards'

withDefaults(
  defineProps<{
    meanings: Pick<CardMeaning, 'translation' | 'definition' | 'definitionTranslation'>[]
    /** Показувати переклад слова. У пулі для єдиного значення він уже є в рядку над списком. */
    showTranslation?: boolean
  }>(),
  { showTranslation: true },
)
</script>

<template>
  <ol class="senses" :class="{ one: meanings.length === 1 }">
    <li v-for="(m, i) in meanings" :key="i" class="sense" :data-n="i + 1">
      <b v-if="showTranslation && m.translation">{{ m.translation }}</b>
      <p v-if="m.definition">{{ m.definition }}</p>
      <p v-if="m.definitionTranslation" class="ua">{{ m.definitionTranslation }}</p>
    </li>
  </ol>
</template>

<style scoped>
.senses { list-style: none; display: flex; flex-direction: column; }
.sense {
  display: grid; grid-template-columns: 26px 1fr; gap: 3px 0; padding: 12px 0;
  border-top: 1px dashed var(--line-soft); overflow-wrap: anywhere;
}
.sense:first-child { border-top: none; }
.sense::before {
  content: attr(data-n); grid-row: 1 / span 3;
  font-size: 13px; font-weight: 800; line-height: 1.6; color: #b888ff;
}
.sense b { grid-column: 2; font-size: 16px; font-weight: 700; line-height: 1.35; }
.sense p { grid-column: 2; font-size: 14px; line-height: 1.55; color: var(--ink-dim); }
.sense p.ua { font-size: 13px; color: var(--ink-muted); }
.senses.one .sense { grid-template-columns: 1fr; }
.senses.one .sense::before { display: none; }
.senses.one .sense b, .senses.one .sense p { grid-column: 1; }
</style>
