import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';

export const BINGO_SIZES = [3, 4, 5] as const;
export type BingoSize = (typeof BINGO_SIZES)[number];

// personal — у кожного своя табличка (на клієнті); shared — одна на всіх.
export const BINGO_MODES = ['personal', 'shared'] as const;
export type BingoMode = (typeof BINGO_MODES)[number];

// Приводимо текст до того, що реально збережемо, ще до валідації:
// - NFC: «й», набране як «и» + комбінований знак (так буває з macOS), і
//   звичайне «й» — один і той самий рядок, тож дублікати ловляться;
// - викидаємо керівні символи (NUL Postgres узагалі не приймає в text — був
//   би 500) і невидимі пробіли нульової ширини на краях;
// - обрізаємо краї й зводимо пробіли всередині до одного.
// Рядок із самих пробілів не пройде MinLength(1), ліміт довжини рахується по
// збереженому тексту, а він збігається з тим, як сервіс порівнює дублікати.
export function cleanBingoText(value: string): string {
  return value
    .normalize('NFC')
    .replace(/(?![\t\n\v\f\r])\p{Cc}/gu, '')
    .replace(/\s+/g, ' ')
    .replace(
      /^[\s\u200B-\u200D\u2060\uFEFF]+|[\s\u200B-\u200D\u2060\uFEFF]+$/g,
      '',
    );
}

const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? cleanBingoText(value) : value,
  );

// Хоч один видимий символ: літера, цифра, розділовий знак чи символ (емодзі —
// це \p{So}). Відсікає рядки з самих невидимих символів.
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

// Створення дошки. Розмір і вільний центр необов'язкові — дефолт як у макеті
// (5×5 з вільним центром); для 4×4 сервіс однаково примусово вимкне центр.
export class CreateBingoBoardDto {
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  @Matches(VISIBLE, { message: 'title must contain visible characters' })
  title!: string;

  @IsOptional()
  @IsIn(BINGO_SIZES)
  size?: BingoSize;

  @IsOptional()
  @IsBoolean()
  freeCenter?: boolean;

  @IsOptional()
  @IsIn(BINGO_MODES)
  mode?: BingoMode;
}

// Зміна налаштувань. Назви тут немає свідомо: її не можна міняти, а
// ValidationPipe(whitelist) мовчки відкине title, якщо його надішлють.
export class UpdateBingoBoardDto {
  @IsOptional()
  @IsIn(BINGO_SIZES)
  size?: BingoSize;

  @IsOptional()
  @IsBoolean()
  freeCenter?: boolean;

  @IsOptional()
  @IsIn(BINGO_MODES)
  mode?: BingoMode;
}

export class AddBingoItemDto {
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(VISIBLE, { message: 'text must contain visible characters' })
  text!: string;
}

// Закреслення клітинки спільної таблички. Значення задаємо явно, а не
// «перемикаємо»: два одночасні кліки по одній клітинці не скасують один одного,
// а повтор запиту нічого не зламає.
export class SetBingoMarkDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  cardId!: string;

  @IsInt()
  index!: number;

  @IsBoolean()
  marked!: boolean;
}

// Скидання закреслень — лише для тієї таблички, яку бачив клієнт.
export class ResetBingoMarksDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  cardId!: string;
}
