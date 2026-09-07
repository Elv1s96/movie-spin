import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { SpinMode } from '../spin-weights';

export class CreateWheelDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;
}

export class UpdateWheelDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;
}

// Додати позицію: або фільм з бібліотеки (movieId), або довільне слово (title).
export class AddItemDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  movieId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  weight?: number;
}

export class UpdateItemWeightDto {
  @IsNumber()
  @Min(0)
  weight!: number;
}

// Спін: опційно обмежити вибір переможця конкретними позиціями (режим «на
// вибування» надсилає id ще активних позицій). Порожньо/відсутньо → усі позиції.
// mode визначає, як ваги перетворюються на шанси (див. spin-weights.ts);
// відсутнє → 'winner'.
export class SpinDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIds?: string[];

  @IsOptional()
  @IsIn(['winner', 'elimination'])
  mode?: SpinMode;
}
