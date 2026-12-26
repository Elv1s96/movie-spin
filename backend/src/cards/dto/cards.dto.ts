import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const MAX_MEANINGS = 8;
export const MAX_TEXT_LENGTH = 1000;
export const MAX_TRANSCRIPTION_LENGTH = 100;

/** Одне значення слова; порожні значення сервіс відкидає. */
export class MeaningDto {
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEXT_LENGTH)
  definition?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  translation?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEXT_LENGTH)
  definitionTranslation?: string;
}

/** Створення картки й повна заміна її вмісту під час редагування. */
export class CardDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  word!: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_TRANSCRIPTION_LENGTH)
  transcription?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  tags?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MEANINGS)
  @ValidateNested({ each: true })
  @Type(() => MeaningDto)
  meanings?: MeaningDto[];
}

/** Звідки брати кожне поле під час автозаповнення. */
export class AutofillSourcesDto {
  @IsIn(['manual', 'gemini'])
  translation!: 'manual' | 'gemini';

  @IsIn(['manual', 'gemini', 'dictionary'])
  definition!: 'manual' | 'gemini' | 'dictionary';

  @IsIn(['manual', 'gemini'])
  definitionTranslation!: 'manual' | 'gemini';
}

/**
 * Запит «заповни картку». У БД нічого не пише: відповідь потрапляє у форму,
 * користувач її перечитує, править і зберігає сам.
 */
export class AutofillDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  word!: string;

  /** Транскрипція, якщо її вже вписано: тоді словник про неї не питаємо. */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TRANSCRIPTION_LENGTH)
  transcription?: string;

  /** Те, що вже вписано у форму вручну. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MEANINGS)
  @ValidateNested({ each: true })
  @Type(() => MeaningDto)
  meanings?: MeaningDto[];

  @ValidateNested()
  @Type(() => AutofillSourcesDto)
  sources!: AutofillSourcesDto;

  /** Скільки значень підібрати, коли визначення пише Gemini або словник. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  count?: number;
}

export class ReviewDto {
  @IsBoolean()
  correct!: boolean;
}
