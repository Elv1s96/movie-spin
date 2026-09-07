import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

// Дзеркало SessionOptions для валідації тіла запиту. Усі поля необов'язкові —
// відсутнє означає «дефолт» (див. normalizeOptions).
export class SessionOptionsDto {
  // 'once' — одна пропозиція на фільм, 'votes' — голосування через Discord.
  @IsOptional()
  @IsIn(['once', 'votes'])
  mode?: 'once' | 'votes';

  // Голосувати за кілька фільмів; false — один голос на гостя за сесію.
  @IsOptional()
  @IsBoolean()
  multiVote?: boolean;

  @IsOptional()
  @IsBoolean()
  askName?: boolean;

  @IsOptional()
  @IsBoolean()
  requireName?: boolean;
}

// Запуск сесії: або колесо, яке вже є (wheelId), або нове за назвою (wheelName).
export class StartSessionDto {
  @IsOptional()
  @IsString()
  wheelId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  wheelName?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => SessionOptionsDto)
  options?: SessionOptionsDto;
}

// Голос гостя за фільм. Ім'я не передається — воно вже в токені гостя.
export class VoteDto {
  @IsString()
  @MinLength(1)
  movieId!: string;
}

// Пропозиція від гостя: тільки фільм із бібліотеки власника.
export class SuggestDto {
  @IsString()
  @MinLength(1)
  movieId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  guestName?: string;
}
