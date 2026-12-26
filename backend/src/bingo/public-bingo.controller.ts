import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { BingoService } from './bingo.service';
import {
  AddBingoItemDto,
  CreateBingoBoardDto,
  ResetBingoMarksDto,
  SetBingoMarkDto,
  UpdateBingoBoardDto,
} from './dto/bingo.dto';
import { BingoThrottlerGuard } from './bingo-throttler.guard';
import { BingoCreateGuard } from './bingo-create.guard';
import {
  BINGO_THROTTLE_CREATE,
  BINGO_THROTTLE_MARK,
  BINGO_THROTTLE_WRITE,
} from './bingo-throttle';

// Бінго без реєстрації: будь-хто створює дошку, будь-хто з токеном її читає
// й редагує. Навмисно без JwtAuthGuard — захист тут не авторизація, а
// непередбачуваний токен, ліміти розміру й частоти запитів з однієї IP.
// Виняток — створення дошки: якщо адмін зняв із модуля «Бінго» опцію
// «для всіх», його пускає BingoCreateGuard лише тим, кому модуль увімкнено.
// Уже створені дошки за посиланням працюють далі для всіх.
//
// Ліміти частоти (див. BingoModule) діють лише на цьому контролері:
// «create» — тільки на створення дошки, «write» — на всі записи разом.
// Читання не обмежуємо: дошку відкривають і оновлюють усі учасники гри.
// «mark» діє лише на закреслення спільної таблички.
@UseGuards(BingoThrottlerGuard)
@SkipThrottle({ [BINGO_THROTTLE_CREATE]: true, [BINGO_THROTTLE_MARK]: true })
@Controller('public/bingo')
export class PublicBingoController {
  constructor(private readonly bingo: BingoService) {}

  @Post()
  @UseGuards(BingoCreateGuard)
  @SkipThrottle({ [BINGO_THROTTLE_CREATE]: false, [BINGO_THROTTLE_MARK]: true })
  create(@Body() dto: CreateBingoBoardDto) {
    return this.bingo.create(dto);
  }

  @Get(':token')
  @SkipThrottle({
    [BINGO_THROTTLE_CREATE]: true,
    [BINGO_THROTTLE_WRITE]: true,
    [BINGO_THROTTLE_MARK]: true,
  })
  findOne(@Param('token') token: string) {
    return this.bingo.findByToken(token);
  }

  /** Розмір і/або вільний центр. Назву змінити не можна. */
  @Patch(':token')
  update(@Param('token') token: string, @Body() dto: UpdateBingoBoardDto) {
    return this.bingo.update(token, dto);
  }

  @Post(':token/items')
  addItem(@Param('token') token: string, @Body() dto: AddBingoItemDto) {
    return this.bingo.addItem(token, dto);
  }

  @Delete(':token/items/:itemId')
  removeItem(@Param('token') token: string, @Param('itemId') itemId: string) {
    return this.bingo.removeItem(token, itemId);
  }

  // ── Спільна табличка (режим 'shared') ──────────────────────────────────
  // Кожен із посиланням рівноправний: формує, закреслює, скидає. Усі три
  // відповідають повною дошкою, щоб клієнт одразу показав свіжий стан.

  @Post(':token/card')
  @HttpCode(200)
  formCard(@Param('token') token: string) {
    return this.bingo.formSharedCard(token);
  }

  @Put(':token/card/marks')
  @SkipThrottle({ [BINGO_THROTTLE_WRITE]: true, [BINGO_THROTTLE_MARK]: false })
  setMark(@Param('token') token: string, @Body() dto: SetBingoMarkDto) {
    return this.bingo.setSharedMark(token, dto);
  }

  @Delete(':token/card/marks')
  resetMarks(@Param('token') token: string, @Body() dto: ResetBingoMarksDto) {
    return this.bingo.resetSharedMarks(token, dto);
  }
}
