<script setup lang="ts">
// Бобіна — рівень слова 0–5 (коробка Лейтнера): кожна правильна відповідь у
// грі «запалює» ще один отвір. З рівня LEARNED_BOX слово вивчене — зелений
// обід і галочка замість осі.
import { computed } from 'vue'
import { LEARNED_BOX, MAX_BOX } from '../lib/cards'

const props = defineProps<{
  /** Рівень слова, 0–5. */
  level: number
  /** Діаметр у пікселях; без нього — 44px або те, що задав батько через --s. */
  size?: number
  /** Червоний обід: слово щойно «загублено» (помилка у грі). */
  lost?: boolean
  /** Приглушена бобіна. */
  off?: boolean
}>()

const level = computed(() => Math.min(MAX_BOX, Math.max(0, Math.round(props.level))))
const label = computed(
  () => `Рівень ${level.value} з ${MAX_BOX}${level.value >= LEARNED_BOX ? ', вивчено' : ''}`,
)
</script>

<template>
  <span
    class="reel"
    :class="[`l${level}`, { lost, off }]"
    :style="size ? { '--s': `${size}px` } : undefined"
    role="img"
    :aria-label="label"
  ><i v-for="n in MAX_BOX" :key="n" /></span>
</template>

<style scoped>
.reel {
  --s: 44px;
  position: relative; display: inline-block; flex: 0 0 var(--s); width: var(--s); height: var(--s); border-radius: 50%;
  border: 1.5px solid rgba(163, 91, 255, 0.55);
  background: radial-gradient(circle, rgba(163, 91, 255, 0.22) 0%, rgba(10, 5, 24, 0.7) 72%);
  transition: border-color 0.18s, box-shadow 0.18s;
}
.reel::before {
  content: ''; position: absolute; left: 50%; top: 50%; width: 12%; height: 12%; margin: -6%;
  border-radius: 50%; background: rgba(163, 91, 255, 0.8);
}
.reel i {
  position: absolute; left: 50%; top: 50%;
  width: calc(var(--s) * 0.24); height: calc(var(--s) * 0.24); margin: calc(var(--s) * -0.12); border-radius: 50%;
  border: 1.5px solid rgba(163, 91, 255, 0.5); background: rgba(7, 4, 15, 0.85);
  transform: rotate(calc(72deg * var(--n))) translateY(calc(var(--s) * -0.3));
  transition: background 0.18s, border-color 0.18s, box-shadow 0.18s;
}
.reel i:nth-child(1) { --n: 0; --c: #22e0ff; }
.reel i:nth-child(2) { --n: 1; --c: #5b8bff; }
.reel i:nth-child(3) { --n: 2; --c: #a35bff; }
.reel i:nth-child(4) { --n: 3; --c: #dc48c8; }
.reel i:nth-child(5) { --n: 4; --c: #ff2d95; }
.reel.l1 i:nth-child(-n+1), .reel.l2 i:nth-child(-n+2), .reel.l3 i:nth-child(-n+3),
.reel.l4 i:nth-child(-n+4), .reel.l5 i {
  background: var(--c); border-color: var(--c); box-shadow: 0 0 calc(var(--s) * 0.2) var(--c);
}
/* рівні 4–5: слово вивчене — зелений обід і галочка замість осі */
.reel.l4, .reel.l5 { border-color: var(--accent-4); box-shadow: 0 0 12px rgba(57, 255, 168, 0.4); }
.reel.l4::before, .reel.l5::before {
  width: 11%; height: 21%; margin: -13% -5.5%; border-radius: 0; background: none;
  border: solid var(--accent-4); border-width: 0 2px 2px 0; transform: rotate(45deg);
}
.reel.lost { border-color: var(--danger); box-shadow: 0 0 12px rgba(255, 77, 109, 0.4); }
.reel.off { opacity: 0.4; }
</style>
