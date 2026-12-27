import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

/** Нова пісня: назву й виконавця вписують у формі, рядки беруть із файлу. */
export class CreateSongDto {
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  artist?: string;

  /** Вміст JSON-файлу як є; формат перевіряє parseLyrics. */
  @IsArray()
  lines!: unknown[];
}

export class MarkDto {
  @IsInt()
  @Min(0)
  line!: number;

  @IsInt()
  @Min(0)
  start!: number;

  @IsInt()
  @Min(1)
  end!: number;

  @IsString()
  cardId!: string;
}

/** Одне або кілька підсвічень за раз («підсвітити всі знайдені»). */
export class AddMarksDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => MarkDto)
  marks!: MarkDto[];
}
