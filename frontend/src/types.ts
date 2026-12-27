/** Модулі, доступ до яких роздає адмін (дзеркало access/modules.ts на бекенді). */
export type ModuleKey = 'movies' | 'subtitles' | 'cards' | 'songs' | 'bingo'

/** owner — головний адмін (один), admin — адмін, user — звичайний юзер. */
export type Role = 'owner' | 'admin' | 'user'

export interface AuthUser {
  id: string
  email: string
  role: Role
  /** Модулі, доступні зараз: роль і опція «для всіх» уже враховані бекендом. */
  modules: ModuleKey[]
}

/** Юзер у списку адмінки; modules — те, що ввімкнено особисто йому. */
export interface AdminUser {
  id: string
  email: string
  role: Role
  blocked: boolean
  modules: ModuleKey[]
  createdAt: string
}

/** Модуль з його загальною опцією «для всіх». */
export interface ModuleSetting {
  key: ModuleKey
  title: string
  forAll: boolean
}

/** Жанр із каталогу користувача (джерело для вибору чипсами). */
export interface Genre {
  id: string
  name: string
  createdAt: string
}

/** Фільм у бібліотеці користувача. */
export interface Movie {
  id: string
  userId: string
  title: string
  description: string | null
  imdbRating: number | null
  posterUrl: string | null
  year: number | null
  genres: string[]
  /** Своє слово, додане на сторінці колеса (у бібліотеці не показується). */
  isCustom: boolean
  watched: boolean
  watchedAt: string | null
  createdAt: string
  updatedAt: string
}

/**
 * Фільм, відданий по публічному посиланню: без userId/isCustom — гостю вони
 * не потрібні, тож бекенд їх не віддає.
 */
export type PublicMovie = Omit<Movie, 'userId' | 'isCustom' | 'updatedAt'>

/** Стан публічного посилання на бібліотеку: token === null — посилання немає. */
export interface ShareInfo {
  token: string | null
}

/** Фільм у колесі + його вага. */
export interface WheelItem {
  id: string
  wheelId: string
  movieId: string
  weight: number
  createdAt: string
  movie: Movie
}

export interface WheelSummary {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  _count: { items: number }
  /** Чи вже є на цьому колесі фільм, переданий у GET /wheels?movieId=… */
  hasMovie?: boolean
}

export interface Wheel {
  id: string
  name: string
  userId: string
  createdAt: string
  updatedAt: string
  items: WheelItem[]
}

export interface SpinResult {
  spinId: string
  index: number
  winner: Movie
  order: string[]
  createdAt: string
}

export interface SpinHistoryEntry {
  id: string
  createdAt: string
  movie: { id: string; title: string; posterUrl: string | null }
}

/**
 * Як гості наповнюють колесо:
 * - `once` — один фільм пропонує хтось один (анонімно або з іменем);
 * - `votes` — за фільм голосують кілька людей, кожен під своїм
 *   Discord-акаунтом, а вага сектора дорівнює кількості голосів.
 */
export type SuggestMode = 'once' | 'votes'

/**
 * Налаштування сесії пропонування. Дзеркало SessionOptions з бекенду —
 * зберігається одним Json-полем, тож нова опція додається сюди й у форму
 * запуску, без міграції БД.
 */
export interface SuggestOptions {
  /** Режим збору: одна пропозиція на фільм чи голосування через Discord. */
  mode: SuggestMode
  /**
   * Гість може голосувати за кілька фільмів (лише режим `votes`).
   * Вимкнено — голос один на сесію: клік по іншому фільму переносить його.
   */
  multiVote: boolean
  /** Питати ім'я гостя перед пропозицією (лише режим `once`). */
  askName: boolean
  /** Ім'я обов'язкове — без нього пропозицію не приймуть. */
  requireName: boolean
}

/** Гість, що увійшов через Discord: те, що видно біля його голосу. */
export interface GuestProfile {
  id: string
  name: string
  avatarUrl: string | null
}

/** Активна сесія пропонування — те, що бачить власник списку. */
export interface SuggestSession {
  id: string
  wheelId: string
  wheelName: string
  options: SuggestOptions
  /** Скільки фільмів уже запропонували гості. */
  count: number
  /** Скільки всього голосів зібрано (режим `votes`; інакше 0). */
  voteCount: number
  createdAt: string
}

/** Один запропонований фільм у відповіді публічного посилання. */
export interface SuggestedEntry {
  movieId: string
  guestName: string | null
  /** Хто проголосував; у режимі `once` завжди порожньо. */
  voters: GuestProfile[]
}

/**
 * Блок пропонування у відповіді публічного посилання.
 * null → сесії немає, сторінка гостя працює лише на перегляд.
 */
export interface PublicSuggest {
  wheelName: string
  options: SuggestOptions
  /** Чи налаштований Discord-логін на сервері. */
  discordEnabled: boolean
  suggested: SuggestedEntry[]
}
