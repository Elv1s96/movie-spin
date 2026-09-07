import { Body, Controller, Delete, Param, Post, UseGuards } from '@nestjs/common';
import { SuggestionsService } from './suggestions.service';
import { SuggestDto, VoteDto } from './dto/suggestion.dto';
import { GuestAuthGuard } from '../guest-auth/guest-auth.guard';
import { CurrentGuest } from '../guest-auth/current-guest.decorator';
import type { GuestProfile } from '../guest-auth/guest-auth.service';

// Записи, доступні без JWT власника: гість пропонує або підтримує фільм по
// токену публічного посилання. Навмисно окремий контролер без JwtAuthGuard —
// усе, що можна зробити цими маршрутами, обмежене активною сесією власника
// токена: поза сесією запит відхиляється, а фільм береться лише з його
// бібліотеки. Голосування додатково вимагає токена гостя (Discord).
@Controller('public/suggestions')
export class PublicSuggestionsController {
  constructor(private readonly suggestions: SuggestionsService) {}

  /** Режим «одна пропозиція на фільм»: анонімно або з іменем. */
  @Post(':token')
  suggest(@Param('token') token: string, @Body() dto: SuggestDto) {
    return this.suggestions.suggest(token, dto);
  }

  /** Режим голосування: голос за фільм від конкретного Discord-гостя. */
  @UseGuards(GuestAuthGuard)
  @Post(':token/votes')
  vote(
    @Param('token') token: string,
    @CurrentGuest() guest: GuestProfile,
    @Body() dto: VoteDto,
  ) {
    return this.suggestions.vote(token, guest, dto.movieId);
  }

  /** Зняти свій голос. Останній знятий голос прибирає фільм із колеса. */
  @UseGuards(GuestAuthGuard)
  @Delete(':token/votes/:movieId')
  unvote(
    @Param('token') token: string,
    @Param('movieId') movieId: string,
    @CurrentGuest() guest: GuestProfile,
  ) {
    return this.suggestions.unvote(token, guest, movieId);
  }
}
