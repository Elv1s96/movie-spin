// Імена лімітів частоти для маршрутів Бінго (ThrottlerModule у BingoModule).
// Окремий файл, щоб контролер і модуль не імпортували одне одного.
export const BINGO_THROTTLE_CREATE = 'bingoCreate';
export const BINGO_THROTTLE_WRITE = 'bingoWrite';
export const BINGO_THROTTLE_MARK = 'bingoMark';

// Створення дошки — найдорожча дія для спаму (новий рядок у базі щоразу).
export const BINGO_CREATE_LIMIT = { ttl: 60 * 60 * 1000, limit: 10 };
// Усі записи разом (створення, PATCH, додавання й видалення варіантів).
export const BINGO_WRITE_LIMIT = { ttl: 60 * 1000, limit: 60 };
// Закреслення спільної таблички — окремий, щедріший ліміт: компанія за одним
// Wi‑Fi має одну IP на всіх і клікає часто, а загальний ліміт записів
// закінчився б посеред гри.
export const BINGO_MARK_LIMIT = { ttl: 60 * 1000, limit: 300 };
