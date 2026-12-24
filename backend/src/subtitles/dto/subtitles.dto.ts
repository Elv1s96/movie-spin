import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

/** Найбільше реплік в одному файлі (повнометражний фільм — це 1500–2500). */
export const MAX_CUES_PER_JOB = 8000;
export const MAX_CUE_LENGTH = 2000;
export const MAX_PROMPT_LENGTH = 20000;

export class PresetDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_PROMPT_LENGTH)
  prompt!: string;
}

export class UpdatePresetDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_PROMPT_LENGTH)
  prompt?: string;
}

/** Запит «напиши промпт під цей твір»: назва й мова оригіналу субтитрів. */
export class GeneratePromptDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(60)
  language!: string;
}

/** Одна репліка розібраного файлу: рядки над текстом (номер, таймкод) і сам текст. */
export class CueDto {
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  head!: string[];

  @IsString()
  @MaxLength(MAX_CUE_LENGTH)
  text!: string;
}

/**
 * Нове фонове завдання. Файл розбирає браузер (він же вгадує кодування),
 * сюди приходить уже структура; бекенд перекладає тексти й зберігає прогрес.
 */
export class CreateJobDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  presetName?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_PROMPT_LENGTH)
  prompt!: string;

  @IsIn(['srt', 'plain'])
  kind!: 'srt' | 'plain';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_CUES_PER_JOB)
  @ValidateNested({ each: true })
  @Type(() => CueDto)
  cues!: CueDto[];

  /** Лише для kind=plain: вихідні рядки файлу, щоб зберегти порожні проміжки. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CUES_PER_JOB * 3)
  @IsString({ each: true })
  @MaxLength(MAX_CUE_LENGTH, { each: true })
  plainLines?: string[];

  /** Лише для kind=plain: індекс рядка у plainLines для кожної репліки. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CUES_PER_JOB)
  @IsInt({ each: true })
  @Min(0, { each: true })
  plainIndex?: number[];
}
