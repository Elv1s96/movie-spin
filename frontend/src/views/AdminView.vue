<script setup lang="ts">
// Адмінка: юзери (створення, модулі, пароль, блокування, видалення, адмінка)
// та загальна опція модуля «для всіх». Що кому дозволено, вирішує бекенд;
// тут ті самі правила лише ховають недоступні кнопки.
import { computed, nextTick, onMounted, ref } from 'vue'
import { http, apiError } from '../api/http'
import { askConfirm } from '../lib/confirm'
import { useAuthStore } from '../stores/auth'
import AppHeader from '../components/AppHeader.vue'
import type { AdminUser, ModuleKey, ModuleSetting, Role } from '../types'

const auth = useAuthStore()

const users = ref<AdminUser[]>([])
const modules = ref<ModuleSetting[]>([])
const loading = ref(true)
const error = ref('')
// id рядка (або ключ модуля), над яким зараз іде запит, — щоб не клацали двічі.
const busy = ref<string | null>(null)

const newEmail = ref('')
const newPassword = ref('')
const newModules = ref<ModuleKey[]>(['movies'])
const creating = ref(false)

const passwordFor = ref<string | null>(null)
const passwordDraft = ref('')
const passwordInput = ref<HTMLInputElement | null>(null)

const isOwner = computed(() => auth.user?.role === 'owner')

const ROLE_LABEL: Record<Role, string> = {
  owner: 'Головний адмін',
  admin: 'Адмін',
  user: 'Юзер',
}

/** Чи може поточний адмін змінювати цього юзера. */
function canManage(u: AdminUser): boolean {
  if (u.role === 'owner') return false
  return u.role === 'user' || isOwner.value
}
/** Пароль головного адміна може змінити лише він сам. */
function canSetPassword(u: AdminUser): boolean {
  return canManage(u) || (u.role === 'owner' && u.id === auth.user?.id)
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short', year: 'numeric' })
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [u, m] = await Promise.all([
      http.get<AdminUser[]>('/admin/users'),
      http.get<ModuleSetting[]>('/admin/modules'),
    ])
    users.value = u.data
    modules.value = m.data
  } catch (e) {
    error.value = apiError(e)
  } finally {
    loading.value = false
  }
}

function replaceUser(u: AdminUser) {
  users.value = users.value.map((x) => (x.id === u.id ? u : x))
}

async function patchUser(u: AdminUser, body: Record<string, unknown>): Promise<boolean> {
  if (busy.value) return false
  busy.value = u.id
  error.value = ''
  try {
    const { data } = await http.patch<AdminUser>(`/admin/users/${u.id}`, body)
    replaceUser(data)
    return true
  } catch (e) {
    error.value = apiError(e)
    return false
  } finally {
    busy.value = null
  }
}

function toggleNewModule(key: ModuleKey) {
  newModules.value = newModules.value.includes(key)
    ? newModules.value.filter((k) => k !== key)
    : [...newModules.value, key]
}

async function create() {
  if (creating.value) return
  creating.value = true
  error.value = ''
  try {
    const { data } = await http.post<AdminUser>('/admin/users', {
      email: newEmail.value.trim(),
      password: newPassword.value,
      modules: newModules.value,
    })
    users.value.push(data)
    newEmail.value = ''
    newPassword.value = ''
    newModules.value = ['movies']
  } catch (e) {
    error.value = apiError(e)
  } finally {
    creating.value = false
  }
}

function toggleModule(u: AdminUser, key: ModuleKey) {
  const next = u.modules.includes(key) ? u.modules.filter((k) => k !== key) : [...u.modules, key]
  void patchUser(u, { modules: next })
}

async function toggleBlocked(u: AdminUser) {
  if (!u.blocked) {
    const ok = await askConfirm({
      title: `Заблокувати ${u.email}?`,
      text: 'Він не зможе ввійти, а його публічні посилання перестануть працювати. Дані залишаться.',
      confirmText: 'Заблокувати',
      danger: true,
    })
    if (!ok) return
  }
  await patchUser(u, { blocked: !u.blocked })
}

async function toggleAdmin(u: AdminUser) {
  const makeAdmin = u.role !== 'admin'
  const ok = await askConfirm({
    title: makeAdmin ? `Дати адмінку ${u.email}?` : `Забрати адмінку в ${u.email}?`,
    text: makeAdmin
      ? 'Адмін бачить усі розділи й керує звичайними юзерами.'
      : 'Він знову стане звичайним юзером зі своїм набором модулів.',
    confirmText: makeAdmin ? 'Дати адмінку' : 'Забрати',
  })
  if (!ok) return
  await patchUser(u, { role: makeAdmin ? 'admin' : 'user' })
}

async function startPassword(u: AdminUser) {
  passwordFor.value = u.id
  passwordDraft.value = ''
  await nextTick()
  passwordInput.value?.focus()
}

async function savePassword(u: AdminUser) {
  if (passwordDraft.value.length < 6) {
    error.value = 'Пароль має бути не коротший за 6 символів'
    return
  }
  if (await patchUser(u, { password: passwordDraft.value })) {
    passwordFor.value = null
    passwordDraft.value = ''
  }
}

async function remove(u: AdminUser) {
  const ok = await askConfirm({
    title: `Видалити ${u.email}?`,
    text: 'Разом з акаунтом назавжди зникнуть усі його колеса, фільми, картки й пресети.',
    confirmText: 'Видалити',
    danger: true,
  })
  if (!ok || busy.value) return
  busy.value = u.id
  error.value = ''
  try {
    await http.delete(`/admin/users/${u.id}`)
    users.value = users.value.filter((x) => x.id !== u.id)
  } catch (e) {
    error.value = apiError(e)
  } finally {
    busy.value = null
  }
}

async function toggleForAll(m: ModuleSetting) {
  if (busy.value) return
  busy.value = m.key
  error.value = ''
  try {
    const { data } = await http.patch<ModuleSetting[]>(`/admin/modules/${m.key}`, { forAll: !m.forAll })
    modules.value = data
    // Набір доступних розділів міг змінитись і для самого адміна-меню.
    await auth.fetchMe()
  } catch (e) {
    error.value = apiError(e)
  } finally {
    busy.value = null
  }
}

onMounted(load)
</script>

<template>
  <div class="page">
    <AppHeader />

    <main class="wrap">
      <div class="head">
        <div class="eyebrow">Адмінка</div>
        <h1>Користувачі й модулі</h1>
      </div>

      <p v-if="error" class="err">{{ error }}</p>
      <div v-if="loading" class="muted">Завантаження…</div>

      <template v-else>
        <section class="panel">
          <h2>Модулі</h2>
          <p class="sub">
            «Для всіх» відкриває модуль кожному, незалежно від особистих налаштувань.
            Для Бінго це ще й створення дошок без входу.
          </p>
          <div class="mods">
            <label v-for="m in modules" :key="m.key" class="mod">
              <span class="mod-title">{{ m.title }}</span>
              <input
                type="checkbox" :checked="m.forAll" :disabled="busy !== null"
                @change="toggleForAll(m)"
              />
              <span class="mod-opt">для всіх</span>
            </label>
          </div>
        </section>

        <section class="panel">
          <h2>Новий користувач</h2>
          <form class="creator" @submit.prevent="create">
            <input v-model="newEmail" class="field" type="email" placeholder="email" required autocomplete="off" />
            <input
              v-model="newPassword" class="field" type="text" placeholder="пароль (мін. 6)"
              minlength="6" required autocomplete="off"
            />
            <button class="btn btn-primary" type="submit" :disabled="creating">
              {{ creating ? '…' : 'Створити' }}
            </button>
          </form>
          <div class="chips">
            <button
              v-for="m in modules" :key="m.key" type="button" class="chip"
              :class="{ on: m.forAll || newModules.includes(m.key) }" :disabled="m.forAll"
              :title="m.forAll ? 'Модуль відкритий для всіх' : undefined"
              :aria-pressed="m.forAll || newModules.includes(m.key)"
              @click="toggleNewModule(m.key)"
            >{{ m.title }}</button>
          </div>
        </section>

        <section class="panel">
          <h2>Користувачі <span class="count">{{ users.length }}</span></h2>
          <div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Роль</th>
                  <th>Модулі</th>
                  <th class="c-act">Дії</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="u in users" :key="u.id" :class="{ blocked: u.blocked }">
                  <td class="c-email">
                    <div class="email">{{ u.email }}</div>
                    <div class="meta">
                      з {{ fmtDate(u.createdAt) }}
                      <span v-if="u.id === auth.user?.id"> · це ти</span>
                      <span v-if="u.blocked" class="tag-blocked">заблоковано</span>
                    </div>
                  </td>
                  <td class="c-role">
                    <span class="role" :class="u.role">{{ ROLE_LABEL[u.role] }}</span>
                  </td>
                  <td class="c-mods">
                    <span v-if="u.role !== 'user'" class="meta">усі модулі</span>
                    <div v-else class="chips">
                      <button
                        v-for="m in modules" :key="m.key" type="button" class="chip"
                        :class="{ on: m.forAll || u.modules.includes(m.key) }"
                        :disabled="m.forAll || busy !== null"
                        :title="m.forAll ? 'Модуль відкритий для всіх' : undefined"
                        :aria-pressed="m.forAll || u.modules.includes(m.key)"
                        @click="toggleModule(u, m.key)"
                      >{{ m.title }}</button>
                    </div>
                  </td>
                  <td class="c-act">
                    <form v-if="passwordFor === u.id" class="acts" @submit.prevent="savePassword(u)">
                      <input
                        :ref="(el) => (passwordInput = el as HTMLInputElement | null)"
                        v-model="passwordDraft" class="field pass" type="text"
                        placeholder="новий пароль" autocomplete="off"
                        @keydown.esc="passwordFor = null"
                      />
                      <button class="btn btn-primary btn-sm" type="submit" :disabled="busy !== null">Зберегти</button>
                      <button class="btn btn-ghost btn-sm" type="button" @click="passwordFor = null">Скасувати</button>
                    </form>
                    <div v-else class="acts">
                      <button
                        v-if="canSetPassword(u)" class="btn btn-ghost btn-sm" type="button"
                        @click="startPassword(u)"
                      >Пароль</button>
                      <template v-if="canManage(u)">
                        <button
                          v-if="isOwner" class="btn btn-ghost btn-sm" type="button" :disabled="busy !== null"
                          @click="toggleAdmin(u)"
                        >{{ u.role === 'admin' ? 'Забрати адмінку' : 'Дати адмінку' }}</button>
                        <button class="btn btn-ghost btn-sm" type="button" :disabled="busy !== null" @click="toggleBlocked(u)">
                          {{ u.blocked ? 'Розблокувати' : 'Заблокувати' }}
                        </button>
                        <button class="btn btn-ghost btn-sm del" type="button" :disabled="busy !== null" @click="remove(u)">
                          Видалити
                        </button>
                      </template>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
    </main>
  </div>
</template>

<style scoped>
.page { min-height: 100vh; }
.wrap { max-width: 1180px; margin: 0 auto; padding: 40px 32px; display: flex; flex-direction: column; gap: 22px; }
.head h1 {
  font-size: 30px; margin-top: 8px; font-weight: 700;
  color: var(--accent-2); text-shadow: 0 0 18px rgba(34, 224, 255, 0.4);
}
.panel { display: flex; flex-direction: column; gap: 14px; }
.panel h2 {
  font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.16em;
  color: var(--ink-dim);
}
.count { color: var(--ink-faint); margin-left: 6px; }
.sub { font-size: 14px; color: var(--ink-muted); line-height: 1.55; max-width: 680px; margin-top: -6px; }

.mods { display: flex; flex-wrap: wrap; gap: 12px; }
.mod {
  display: flex; align-items: center; gap: 10px; padding: 12px 16px; cursor: pointer;
  border: 1.5px solid var(--line-soft); border-radius: 12px;
  background: rgba(24, 17, 48, 0.7);
}
.mod-title { font-size: 15px; font-weight: 600; margin-right: 8px; }
.mod-opt { font-size: 12px; color: var(--ink-muted); letter-spacing: 0.06em; }
.mod input { width: 16px; height: 16px; accent-color: var(--accent); cursor: pointer; }

.creator { display: flex; gap: 12px; }
.creator .field { flex: 1; min-width: 0; }

.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip {
  padding: 5px 12px; border-radius: 999px; cursor: pointer;
  font-size: 12px; font-weight: 600; white-space: nowrap;
  border: 1px solid var(--line-soft); background: rgba(255, 255, 255, 0.03); color: var(--ink-faint);
  transition: color 0.18s, border-color 0.18s, background 0.18s;
}
.chip:hover:not(:disabled) { border-color: var(--accent-2); color: var(--accent-2); }
.chip.on { color: var(--accent); border-color: rgba(255, 45, 149, 0.5); background: rgba(255, 45, 149, 0.12); }
.chip:disabled { cursor: not-allowed; opacity: 0.6; }

.tbl-wrap {
  border: 1.5px solid var(--line-soft); border-radius: 14px;
  background: linear-gradient(180deg, rgba(24, 17, 48, 0.85) 0%, rgba(13, 8, 28, 0.9) 100%);
  box-shadow: 0 0 30px -12px var(--accent-3), 0 16px 40px rgba(0, 0, 0, 0.45);
  overflow-x: auto;
}
.tbl { width: 100%; border-collapse: collapse; }
.tbl thead th {
  background: rgba(163, 91, 255, 0.10); text-align: left; padding: 13px 16px;
  font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase;
  color: var(--ink-muted); border-bottom: 1px solid var(--line-soft); white-space: nowrap;
}
.tbl tbody td { padding: 12px 16px; border-bottom: 1px solid rgba(140, 100, 255, 0.12); vertical-align: middle; }
.tbl tbody tr:last-child td { border-bottom: none; }
.tbl tbody tr.blocked .email { color: var(--ink-faint); text-decoration: line-through; }
.tbl .c-act { text-align: right; }

.email { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
.meta { font-size: 12px; color: var(--ink-faint); margin-top: 2px; }
.tag-blocked { margin-left: 8px; color: var(--danger); }
.role { font-size: 12px; font-weight: 700; white-space: nowrap; color: var(--ink-muted); }
.role.owner { color: var(--accent-4); }
.role.admin { color: var(--accent-2); }

.acts { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; align-items: center; }
.acts .btn { white-space: nowrap; }
.pass { padding: 8px 12px; font-size: 14px; width: 170px; }
.btn.del:hover:not(:disabled) { border-color: var(--danger); color: var(--danger); box-shadow: 0 0 12px -2px var(--danger); }

.muted { color: var(--ink-faint); font-size: 15px; }
.err { color: var(--danger); font-size: 14px; }

@media (max-width: 720px) {
  .wrap { padding: 24px 16px; }
  .creator { flex-direction: column; }
  .tbl thead { display: none; }
  .tbl, .tbl tbody, .tbl tr, .tbl td { display: block; }
  .tbl tbody td { border-bottom: none; padding: 6px 16px; }
  .tbl tbody tr { padding: 10px 0; border-bottom: 1px solid rgba(140, 100, 255, 0.12); }
  .tbl .c-act { text-align: left; }
  .acts { justify-content: flex-start; }
}
</style>
