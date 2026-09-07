import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentGuest } from './current-guest.decorator';
import { GuestAuthGuard } from './guest-auth.guard';
import { GuestAuthService } from './guest-auth.service';
import type { GuestProfile } from './guest-auth.service';

/**
 * Вхід гостя через Discord — без JWT власника, бо гість якраз і не має акаунта.
 * Усе, що дає отриманий тут токен, — голосувати за фільми в активній сесії
 * власника посилання.
 */
@Controller('public/guest')
export class GuestAuthController {
  constructor(private readonly guests: GuestAuthService) {}

  /**
   * Чи налаштований Discord-логін на цьому сервері. Потрібно власнику: без
   * ключів режим голосування не запуститься, тож і пропонувати його марно.
   */
  @Get('config')
  config() {
    return { discordEnabled: this.guests.enabled };
  }

  /** Старт OAuth: редірект на Discord. token — токен публічного посилання. */
  @Get('discord')
  start(@Query('token') token: string, @Res() res: Response) {
    res.redirect(this.guests.authorizeUrl(token));
  }

  /** Куди Discord повертає гостя. Далі — назад на сторінку посилання. */
  @Get('discord/callback')
  async callback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Res() res: Response,
  ) {
    res.redirect(await this.guests.handleCallback(code, state));
  }

  /** Перевірка збереженого токена при завантаженні сторінки гостя. */
  @UseGuards(GuestAuthGuard)
  @Get('me')
  me(@CurrentGuest() guest: GuestProfile) {
    return guest;
  }
}
