import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleGuard } from '../access/module.guard';
import { RequireModule } from '../access/require-module.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/jwt.strategy';
import { GeminiService } from '../gemini/gemini.service';
import { CardsService } from './cards.service';
import { CardsAutofillService } from './cards-autofill.service';
import { AutofillDto, CardDto, ReviewDto } from './dto/cards.dto';

// Картки для вивчення англійської: пул слів користувача, автозаповнення
// перекладів і визначень, облік повторень. Сама гра живе у браузері.
@UseGuards(JwtAuthGuard, ModuleGuard)
@RequireModule('cards')
@Controller('cards')
export class CardsController {
  constructor(
    private readonly cards: CardsService,
    private readonly autofillService: CardsAutofillService,
    private readonly gemini: GeminiService,
  ) {}

  /** Чи доступний Gemini — щоб форма одразу показала, які джерела працюють. */
  @Get('config')
  config() {
    return { gemini: !!this.gemini.apiKey };
  }

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.cards.list(user.id);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CardDto) {
    return this.cards.create(user.id, dto);
  }

  /** Чернетка значень для форми; у БД нічого не пише. */
  @Post('autofill')
  @HttpCode(200)
  autofill(@Body() dto: AutofillDto) {
    return this.autofillService.autofill(dto);
  }

  /** Імпорт слів із JSON-файлу (формат — у frontend/public/cards.example.json). */
  @Post('import')
  @HttpCode(200)
  importMany(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.cards.importMany(user.id, body);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CardDto,
  ) {
    return this.cards.update(id, user.id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.cards.remove(id, user.id);
  }

  @Post(':id/review')
  @HttpCode(200)
  review(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReviewDto,
  ) {
    return this.cards.review(id, user.id, dto.correct);
  }
}
