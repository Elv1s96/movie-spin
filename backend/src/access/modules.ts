// Модулі застосунку, доступ до яких роздає адмін. Ключі зберігаються рядками
// в User.modules і ModuleSetting.key; новий модуль — це новий запис тут,
// @RequireModule на його контролері й пункт меню на фронті.
export const MODULES = [
  { key: 'movies', title: 'Кіно' },
  { key: 'subtitles', title: 'Субтитри' },
  { key: 'cards', title: 'Картки' },
  { key: 'songs', title: 'Пісні' },
  { key: 'bingo', title: 'Бінго' },
] as const;

export type ModuleKey = (typeof MODULES)[number]['key'];

export const MODULE_KEYS: ModuleKey[] = MODULES.map((m) => m.key);

/** Що отримує новий юзер, поки адмін не змінить набір. */
export const DEFAULT_MODULES: ModuleKey[] = ['movies'];

export const ROLES = ['owner', 'admin', 'user'] as const;
export type Role = (typeof ROLES)[number];

export function isAdminRole(role: string): boolean {
  return role === 'owner' || role === 'admin';
}
