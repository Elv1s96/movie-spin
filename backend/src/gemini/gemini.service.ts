import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';

export interface SubtitleLine {
  id: number;
  text: string;
}

export interface ContextPair {
  source: string;
  translation: string;
}

/** Те, що нас цікавить у відповіді generateContent. */
interface GeminiResponse {
  promptFeedback?: { blockReason?: string };
  candidates?: {
    finishReason?: string;
    content?: { parts?: { text?: string; thought?: boolean }[] };
  }[];
  error?: GeminiError;
}

interface GeminiError {
  message?: string;
  details?: { retryDelay?: string; violations?: { quotaId?: string }[] }[];
}

/**
 * Вичерпано квоту ключа. retryAfterMs — скільки чекати за даними самого
 * Gemini; daily — це денний ліміт (чекати години), а не хвилинний.
 */
export class GeminiRateLimitError extends HttpException {
  constructor(
    readonly retryAfterMs: number,
    readonly daily: boolean,
  ) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: daily
          ? `Вичерпано денний ліміт Gemini. Квота відновиться приблизно через ${formatWait(retryAfterMs)}.`
          : `Вичерпано хвилинний ліміт Gemini. Спробуй приблизно через ${formatWait(retryAfterMs)}.`,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/** Gemini тимчасово недосяжний (обрив, таймаут, 5xx) — варто повторити пізніше. */
export class GeminiUnavailableError extends BadGatewayException {}

/** «2 год 15 хв», «40 с» — для повідомлень про очікування. */
export function formatWait(ms: number): string {
  const sec = Math.max(1, Math.ceil(ms / 1000));
  if (sec < 90) return `${sec} с`;
  const min = Math.ceil(sec / 60);
  if (min < 90) return `${min} хв`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} год ${m} хв` : `${h} год`;
}

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
// Ланцюжок за замовчуванням: спершу найсильніша з доступних на безкоштовному
// тарифі, далі запасні — на них черга переходить, коли попередня вичерпала
// денний ліміт (у gemini-helium це лише 20 запитів на добу) або не відповідає.
const DEFAULT_MODELS = [
  'gemini-helium',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
];
/** Модель зависла чи віддала 5xx — пробуємо її знову за кілька хвилин. */
const MODEL_DOWN_COOLDOWN_MS = 3 * 60_000;
/** Моделі немає в тарифі ключа — повертаємось до неї нескоро. */
const MODEL_OFF_COOLDOWN_MS = 6 * 60 * 60_000;

interface Cooldown {
  until: number;
  reason: 'day' | 'minute' | 'down' | 'off';
}

/** Модель не існує або не входить у тариф ключа. */
class ModelOffError extends Error {
  constructor(readonly model: string) {
    super(`Модель «${model}» недоступна для цього ключа`);
  }
}
/** Частина на 200 реплік перекладається до пари хвилин; довше — модель зависла. */
const REQUEST_TIMEOUT_MS = 180_000;

// Субтитри до кіно повні лайки й насильства — фільтри вимикаємо, інакше
// модель відмовляється перекладати звичайні репліки.
const SAFETY_SETTINGS = [
  'HARM_CATEGORY_HARASSMENT',
  'HARM_CATEGORY_HATE_SPEECH',
  'HARM_CATEGORY_SEXUALLY_EXPLICIT',
  'HARM_CATEGORY_DANGEROUS_CONTENT',
].map((category) => ({ category, threshold: 'BLOCK_NONE' }));

const RESPONSE_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      id: { type: 'integer' },
      text: { type: 'string' },
    },
    required: ['id', 'text'],
  },
};

// Дописується після промпту користувача. Його шаблони писані під чат
// («не чіпай таймкоди», «віддай у codeblock») — тут таймкодів у запиті немає
// взагалі, тож прямо кажемо, що технічний формат важливіший за ці вказівки.
const FORMAT_RULES = `
=== ТЕХНІЧНИЙ ФОРМАТ (має пріоритет над будь-якими вказівками вище про таймкоди, структуру файлу, codeblock чи вигляд відповіді) ===
- Ти отримуєш JSON-масив реплік виду {"id": число, "text": "репліка"}. Таймкодів у ньому немає: застосунок сам поверне їх на місце.
- Поверни ЛИШЕ JSON-масив тієї самої довжини, з тими самими id у тому самому порядку; у полі text — переклад цієї репліки українською.
- Одна вхідна репліка = одна вихідна. Не об'єднуй, не розділяй і не пропускай репліки, навіть якщо речення розірване між кількома.
- Зберігай переноси рядків (\\n) усередині репліки приблизно там само, де в оригіналі, і не додавай порожніх рядків.
- Теги та службові позначки (<i>, </i>, <b>, {\\an8}, ♪, тире на початку репліки діалогу) лишай без змін.
- Репліку, якій переклад не потрібен (число, ім'я, вигук), поверни як є.
- Мову оригіналу визнач сам; вона може відрізнятися від зазначеної вище.`;

// Зразок промпту, який користувач вважає еталоном структури. Генератор
// пише за ним промпт під інший твір і мову; сам зразок у переклад не йде.
const PROMPT_EXAMPLE = `Ти — професійний перекладач субтитрів для фільмів та серіалів. Твоє завдання — перекласти субтитри з польської мови на українську. Це субтитри до серіалу «Ліхтарі» (Lanterns) від HBO (2026 рік) за мотивами коміксів DC.

Ось контекст та інформація про серіал:
- Назва: «Ліхтарі» (Lanterns)
- Епоха / Роки: Сучасність (новий кіновсесвіт DCU).
- Країна / Місце подій: Земля, провінційна глибинка США (з відлунням космічних просторів DC).
- Суть: Похмурий, приземлений детективний трилер у стилістиці «Справжнього детектива» (True Detective). Двоє міжгалактичних поліцейських — бувалий, цинічний ветеран Гал Джордан та молодий, принциповий рекрут Джон Стюарт — беруться за розслідування моторошного вбивства в самому серці Америки. Локальна справа швидко переростає в темну, масштабну таємницю, пов'язану з глобальною космічною загрозою.

ЖОРСТКІ ПРАВИЛА ПЕРЕКЛАДУ:

1. Жодної кальки та полонізмів:
- Абсолютна заборона на дослівний переклад (калькування) польських фраз та ідіом.
- Уникай хибних друзів перекладача (наприклад, "uroda" — це краса, а не врода/потвора, "czas" — час, "sklep" — магазин тощо).
- Адаптуй синтаксис: уникай типових польських конструкцій, роби репліки персонажів живими та органічними для української мови.

2. Граматична чистота:
- Не використовуй активні дієприкметники теперішнього часу (з суфіксами -уч-, -юч-, -ач-, -яч- типу "бігучий", "знаючий", "шукаючий"). Замінюй їх на підрядні речення («той, що…»), іменники або дієприслівники, де це доречно.
- Уникай пасивних конструкцій на -ся (замість "справа розслідується" -> "справу розслідують").

3. Багатство української мови та милозвучність:
- Використовуй питому українську лексику, природний сленг, детективні ідіоми та багаті синоніми.
- Обов'язково дотримуйся правил милозвучності (чергування у/в, і/й/та, з/із/зі).

4. Власні назви та термінологія:
- Перекладай імена, назви та поняття згідно з каноном коміксів DC та українським дубляжем:
  * Hal Jordan -> Гал Джордан
  * John Stewart -> Джон Стюарт
  * Green Lantern Corps -> Корпус Зелених Ліхтарів
  * Power Ring -> Перстень Сили (або Кільце Сили)
  * Guardians of the Universe -> Вартові Всесвіту
  * Oa -> Оа
  * Sector 2814 -> Сектор 2814
  * Central Power Battery -> Центральна Батарея Сили

5. Тон, вік та нецензурна лексика:
- Передавай стиль неонуару, жорсткого поліцейського процедуралу та саркастичної динаміки між старим циніком (Гал) і стриманим новачком-військовим (Джон). Мова має звучати як жива розмова копів і детективів, а не сухий переклад.
- ЗБЕРІГАЙ УСЮ НЕЦЕНЗУРНУ ЛЕКСИКУ. Якщо в польському тексті є лайка (kurwa, pierdolić, chuj тощо), перекладай її відповідними українськими матюками або міцною лайкою. Не пом'якшуй і не цензуруй.`;

const PROMPT_WRITER_RULES = `Ти готуєш промпти для перекладача субтитрів. Користувач називає фільм або серіал і мову оригіналу субтитрів, а ти пишеш промпт перекладу українською саме під цей твір — за структурою зразка нижче.

Що зробити:
- Збережи структуру зразка: вступ, блок «контекст та інформація», п'ять розділів «ЖОРСТКИХ ПРАВИЛ» у тому самому порядку. Розділи 2 і 3 (граматична чистота, милозвучність) перенеси майже дослівно, підлаштувавши лише жанрові слова.
- Вступ і контекст: українська назва (як у прокаті чи на стримінгу в Україні) та оригінальна, студія або канал, рік, епоха, місце подій, суть на 2–4 речення без спойлерів розв'язки.
- Розділ 1 перепиши під вказану мову оригіналу: назви характерні для неї кальки й наведи 3–5 справжніх хибних друзів перекладача саме для пари «ця мова → українська», а також типові синтаксичні пастки (для англійської, наприклад, зайві присвійні займенники, you -> ти/ви за стосунками героїв).
- Розділ 4: 6–12 рядків «оригінал -> український відповідник» — головні герої, місця, організації, ключові терміни твору. Орієнтуйся на офіційний український дубляж або усталені переклади; імена подавай в оригінальному написанні твору, а не мовою субтитрів.
- Розділ 5: жанр, манера мовлення героїв і стосунки між ними; правило про нецензурну лексику збережи, а приклади лайки дай мовою оригіналу субтитрів. Для дитячого чи сімейного твору заміни його на вимогу мови, відповідної вікові глядача.
- Якщо назва неоднозначна (є кілька фільмів чи серіалів), вибери найвідоміший або найновіший і чітко вкажи рік.
- Якщо чогось не знаєш напевно, НЕ вигадуй: постав у цьому місці позначку у квадратних дужках, наприклад [уточни рік] чи [додай імена героїв]. Те саме, якщо твору не знаєш узагалі: лиши структуру й правила під мову, а факти — позначками.
- Не пиши нічого про таймкоди, структуру файлу, codeblock чи формат відповіді — це додається окремо.

Відповідай ЛИШЕ текстом готового промпту українською: без вступних слів, пояснень, markdown-розмітки та посилань на джерела.

=== ЗРАЗОК (серіал «Ліхтарі», переклад із польської) ===
${PROMPT_EXAMPLE}
=== КІНЕЦЬ ЗРАЗКА ===`;

/** Знімає ```-обгортку та позначки джерел [1], [2, 3], які лишає пошук. */
function cleanPrompt(raw: string): string {
  return raw
    .trim()
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/\s*```$/, '')
    .replace(/ ?\[\d+(?:,\s*\d+)*\]/g, '')
    .trim();
}

@Injectable()
export class GeminiService {
  private readonly logger = new Logger(GeminiService.name);

  constructor(private readonly config: ConfigService) {}

  get apiKey(): string {
    return (this.config.get<string>('GEMINI_API_KEY') ?? '').trim();
  }

  /** Моделі в порядку переваги: GEMINI_MODEL (через кому) або типовий ланцюжок. */
  get models(): string[] {
    const list = (this.config.get<string>('GEMINI_MODEL') ?? '')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    return list.length ? list : DEFAULT_MODELS;
  }

  /** Модель, яка відповіла на останній запит (для підказки користувачеві). */
  lastModel: string | null = null;
  private readonly cooldown = new Map<string, Cooldown>();

  private assertConfigured() {
    if (!this.apiKey) {
      throw new ServiceUnavailableException(
        'Ключ Gemini не налаштовано: додай GEMINI_API_KEY у backend/.env',
      );
    }
  }

  /** Пошук Google недоступний на цьому ключі — до цього часу не пробуємо знову. */
  private searchOffUntil = 0;

  /**
   * Пише промпт перекладу під конкретний фільм чи серіал за зразком
   * PROMPT_EXAMPLE. Спершу пробує з пошуком Google (свіжі прем'єри модель
   * може не знати); якщо ключ пошуку не дозволяє — без нього.
   */
  async generatePrompt(
    title: string,
    language: string,
  ): Promise<{ prompt: string; searched: boolean }> {
    this.assertConfigured();
    const base = {
      systemInstruction: { parts: [{ text: PROMPT_WRITER_RULES }] },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text:
                `Назва фільму або серіалу: ${title}\n` +
                `Мова оригіналу субтитрів: ${language}\n\n` +
                'Напиши промпт для перекладу цих субтитрів українською.',
            },
          ],
        },
      ],
      safetySettings: SAFETY_SETTINGS,
    };

    if (Date.now() > this.searchOffUntil) {
      try {
        // Напряму до основної моделі: відмова в пошуку — не привід її «остуджувати».
        const text = await this.callModel(this.models[0], {
          ...base,
          tools: [{ google_search: {} }],
        });
        return { prompt: cleanPrompt(text), searched: true };
      } catch (e) {
        this.searchOffUntil = Date.now() + 60 * 60 * 1000;
        this.logger.warn(
          `Gemini: пошук Google недоступний, генерую без нього (${
            e instanceof Error ? e.message : 'помилка'
          })`,
        );
      }
    }
    const text = await this.callApi(base);
    return { prompt: cleanPrompt(text), searched: false };
  }

  /**
   * Перекладає одну частину реплік. Гарантує, що у відповіді є кожен id із
   * запиту — інакше кидає помилку, а фронт ділить частину навпіл і пробує знову.
   */
  async translate(
    prompt: string,
    lines: SubtitleLine[],
    context: ContextPair[] = [],
  ): Promise<SubtitleLine[]> {
    this.assertConfigured();

    const body = {
      systemInstruction: {
        parts: [{ text: `${prompt.trim()}\n${FORMAT_RULES}` }],
      },
      contents: [
        { role: 'user', parts: [{ text: buildUserText(lines, context) }] },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: RESPONSE_SCHEMA,
      },
      safetySettings: SAFETY_SETTINGS,
    };

    // Друга спроба — лише коли модель відповіла, але загубила чи зіпсувала
    // репліки; мережеві збої та ліміти обробляє callApi.
    let lastProblem = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await this.callApi(body);
      const parsed = parseLines(raw);
      if (parsed) {
        const byId = new Map(parsed.map((l) => [l.id, l.text]));
        const missing = lines.filter((l) => !byId.has(l.id));
        if (!missing.length) {
          return lines.map((l) => ({ id: l.id, text: byId.get(l.id)! }));
        }
        lastProblem = `бракує ${missing.length} з ${lines.length} реплік`;
      } else {
        lastProblem = 'відповідь не є JSON-масивом реплік';
      }
      this.logger.warn(`Gemini: ${lastProblem} (спроба ${attempt + 1})`);
    }
    throw new BadGatewayException(
      `Модель повернула неповну відповідь: ${lastProblem}`,
    );
  }

  /**
   * Чи можна цьому акаунту витрачати квоту ключа. Список спільний для всіх
   * розділів, що ходять у Gemini (SUBTITLES_ALLOWED_EMAILS; порожньо — усім).
   */
  isAllowed(email: string): boolean {
    const list = (this.config.get<string>('SUBTITLES_ALLOWED_EMAILS') ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return !list.length || list.includes(email.toLowerCase());
  }

  /**
   * Один запит зі структурованою відповіддю: повертає розібраний JSON за
   * схемою. Друга спроба — лише коли модель відповіла не-JSON.
   */
  async generateJson(
    system: string,
    userText: string,
    schema: unknown,
  ): Promise<unknown> {
    this.assertConfigured();
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: schema,
      },
      safetySettings: SAFETY_SETTINGS,
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await this.callApi(body);
      try {
        return JSON.parse(
          raw
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/, ''),
        );
      } catch {
        this.logger.warn(`Gemini: відповідь не є JSON (спроба ${attempt + 1})`);
      }
    }
    throw new BadGatewayException(
      'Модель повернула відповідь не у форматі JSON',
    );
  }

  /**
   * Виклик generateContent через ланцюжок моделей. Модель, що вичерпала ліміт
   * або не відповідає, «остигає» до відомого часу, а запит іде до наступної.
   * Якщо не лишилось жодної — кидає помилку з часом, коли з'явиться перша.
   */
  private async callApi(body: unknown): Promise<string> {
    const now = Date.now();
    for (const model of this.models) {
      if ((this.cooldown.get(model)?.until ?? 0) > now) continue;
      try {
        const text = await this.callModel(model, body);
        this.cooldown.delete(model);
        this.lastModel = model;
        return text;
      } catch (e) {
        if (e instanceof GeminiRateLimitError) {
          this.cool(model, e.retryAfterMs, e.daily ? 'day' : 'minute');
        } else if (e instanceof GeminiUnavailableError) {
          this.cool(model, MODEL_DOWN_COOLDOWN_MS, 'down');
        } else if (e instanceof ModelOffError) {
          this.cool(model, MODEL_OFF_COOLDOWN_MS, 'off');
        } else {
          throw e;
        }
      }
    }
    throw this.exhaustedError();
  }

  private cool(model: string, ms: number, reason: Cooldown['reason']) {
    this.logger.warn(
      `Gemini: модель ${model} відпочиває ${formatWait(ms)} (${reason})`,
    );
    this.cooldown.set(model, { until: Date.now() + ms, reason });
  }

  /** Усі моделі недоступні: помилка за тією, що повернеться першою. */
  private exhaustedError(): Error {
    const states = this.models
      .map((m) => this.cooldown.get(m))
      .filter((c): c is Cooldown => !!c && c.reason !== 'off')
      .sort((a, b) => a.until - b.until);
    const next = states[0];
    if (!next) {
      return new ServiceUnavailableException(
        `Жодна з моделей (${this.models.join(', ')}) недоступна для цього ключа Gemini: перевір GEMINI_MODEL або тариф`,
      );
    }
    const ms = Math.max(1000, next.until - Date.now());
    if (next.reason === 'down') {
      return new GeminiUnavailableError('Gemini тимчасово не відповідає');
    }
    return new GeminiRateLimitError(ms, next.reason === 'day');
  }

  /** Один запит до однієї моделі; помилки — типізовані, без повторів. */
  private async callModel(model: string, body: unknown): Promise<string> {
    const url = `${API_BASE}/${encodeURIComponent(model)}:generateContent`;
    const res = await axios
      .post<GeminiResponse>(url, body, {
        headers: { 'x-goog-api-key': this.apiKey },
        timeout: REQUEST_TIMEOUT_MS,
        validateStatus: () => true,
      })
      .catch((e: unknown) => {
        // Таймаут чи обрив з'єднання — ключ у повідомлення не потрапляє.
        const msg = axios.isAxiosError(e)
          ? (e.code ?? e.message)
          : 'невідома помилка';
        throw new GeminiUnavailableError(
          `Не вдалося зв'язатися з Gemini: ${msg}`,
        );
      });

    if (res.status === 200) return extractText(res.data);

    const err: GeminiError = res.data?.error ?? {};
    const message = typeof err.message === 'string' ? err.message : '';

    if (res.status === 429) {
      // limit: 0 — модель узагалі не входить у тариф ключа; чекати марно.
      if (/limit: 0\b/.test(message)) throw new ModelOffError(model);
      const retryMs = retryDelayMs(err);
      const daily = isDailyLimit(err, retryMs);
      throw new GeminiRateLimitError(
        retryMs ?? (daily ? 60 * 60_000 : 60_000),
        daily,
      );
    }
    if (res.status === 400 && /API key/i.test(message)) {
      throw new ServiceUnavailableException(
        'Gemini не прийняв ключ: перевір GEMINI_API_KEY',
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new ServiceUnavailableException(
        'Gemini відхилив ключ або доступ до моделі',
      );
    }
    if (res.status === 404) throw new ModelOffError(model);
    this.logger.error(
      `Gemini ${model} ${res.status}: ${message.slice(0, 300)}`,
    );
    if (res.status >= 500) {
      throw new GeminiUnavailableError(
        `Gemini тимчасово недоступний (${res.status})`,
      );
    }
    throw new BadGatewayException(`Помилка Gemini (${res.status})`);
  }
}

function buildUserText(lines: SubtitleLine[], context: ContextPair[]): string {
  const parts: string[] = [];
  if (context.length) {
    parts.push(
      'Попередні репліки з уже готовим перекладом — лише для контексту й узгодження стилю, ' +
        'їх НЕ треба перекладати чи повертати:',
      JSON.stringify(context),
      '',
    );
  }
  parts.push('Переклади ці репліки:', JSON.stringify(lines));
  return parts.join('\n');
}

/** Дістає текст відповіді або пояснює, чому його немає (блокування, обрізання). */
function extractText(data: GeminiResponse | undefined): string {
  const blockReason = data?.promptFeedback?.blockReason;
  if (blockReason) {
    throw new UnprocessableEntityException(
      `Gemini заблокував запит (${blockReason})`,
    );
  }
  const candidate = data?.candidates?.[0];
  const finish = candidate?.finishReason;
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => typeof p?.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('');

  if (finish && finish !== 'STOP') {
    if (finish === 'MAX_TOKENS') {
      // Частина завелика для однієї відповіді — фронт поділить її навпіл.
      throw new BadGatewayException(
        'Модель повернула неповну відповідь: обрізано за довжиною',
      );
    }
    throw new UnprocessableEntityException(
      `Gemini не завершив переклад (${finish})`,
    );
  }
  if (!text)
    throw new BadGatewayException(
      'Модель повернула неповну відповідь: порожньо',
    );
  return text;
}

function parseLines(raw: string): SubtitleLine[] | null {
  // JSON-режим віддає чистий JSON, але про всяк випадок знімаємо ```-обгортку.
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  let data: unknown;
  try {
    data = JSON.parse(cleaned);
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const out: SubtitleLine[] = [];
  for (const item of data as { id?: unknown; text?: unknown }[]) {
    const id = Number(item?.id);
    const text = item?.text;
    if (Number.isInteger(id) && typeof text === 'string') {
      out.push({ id, text });
    }
  }
  return out;
}

/** Google кладе рекомендовану паузу в error.details[].retryDelay, напр. "23s". */
function retryDelayMs(err: GeminiError): number | null {
  const details = Array.isArray(err.details) ? err.details : [];
  for (const d of details) {
    const m =
      typeof d?.retryDelay === 'string'
        ? /^([\d.]+)s$/.exec(d.retryDelay)
        : null;
    if (m) return Math.ceil(Number(m[1]) * 1000);
  }
  return null;
}

/** Денний ліміт: так каже назва квоти або чекати треба довше за 10 хвилин. */
function isDailyLimit(err: GeminiError, retryMs: number | null): boolean {
  if (retryMs !== null) return retryMs > 10 * 60_000;
  const details = Array.isArray(err.details) ? err.details : [];
  return details.some((d) =>
    (d.violations ?? []).some((v) => /PerDay/i.test(v.quotaId ?? '')),
  );
}
