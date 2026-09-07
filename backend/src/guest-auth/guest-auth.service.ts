import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service';

/** Гість, як його бачить фронт і маршрути голосування. */
export interface GuestProfile {
  id: string;
  name: string;
  avatarUrl: string | null;
}

/**
 * Токен гостя навмисно несе claim kind: 'guest'. Підпис той самий (JWT_SECRET),
 * але JwtStrategy власника такий токен відкидає — гість не має доступу до
 * жодного маршруту з JwtAuthGuard, лише до голосування по публічному посиланню.
 */
interface GuestJwtPayload {
  sub: string;
  kind: 'guest';
}

/** Проміжний state OAuth: памʼятає, на яке посилання повертати гостя. */
interface StatePayload {
  kind: 'discord-state';
  shareToken: string;
}

const DISCORD_API = 'https://discord.com/api';
const GUEST_TOKEN_TTL = '30d';
const STATE_TTL = '10m';

@Injectable()
export class GuestAuthService {
  private readonly logger = new Logger(GuestAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Discord-логін доступний, лише якщо застосунок зареєстровано й ключі задані
   * у змінних оточення. Без них режим голосування не запускається, а гостю
   * не показується кнопка входу.
   */
  get enabled(): boolean {
    return !!this.clientId && !!this.clientSecret;
  }

  private get clientId() {
    return this.config.get<string>('DISCORD_CLIENT_ID', '');
  }

  private get clientSecret() {
    return this.config.get<string>('DISCORD_CLIENT_SECRET', '');
  }

  /** Адреса фронту — куди повертати гостя після Discord. */
  private get appUrl(): string {
    const raw =
      this.config.get<string>('APP_URL') ||
      this.config.get<string>('CORS_ORIGIN') ||
      'http://localhost:5173';
    // CORS_ORIGIN у проді може бути '*' — на таке не редіректнеш.
    const url = raw === '*' ? 'http://localhost:5173' : raw;
    return url.replace(/\/+$/, '');
  }

  /**
   * Redirect URI має збігатися до символу з тим, що вписано в налаштуваннях
   * Discord-застосунку. За замовчуванням — цей же бекенд за адресою фронту
   * (у деві /api проксіює Vite, у проді — nginx).
   */
  private get redirectUri(): string {
    return (
      this.config.get<string>('DISCORD_REDIRECT_URI') ||
      `${this.appUrl}/api/public/guest/discord/callback`
    );
  }

  /** Куди відправити браузер гостя, щоб він увійшов через Discord. */
  authorizeUrl(shareToken: string): string {
    if (!this.enabled) {
      throw new BadRequestException('Discord-логін не налаштований на сервері');
    }
    if (!shareToken) throw new BadRequestException('Немає токена посилання');

    const state = this.jwt.sign(
      { kind: 'discord-state', shareToken } satisfies StatePayload,
      { expiresIn: STATE_TTL },
    );
    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      // Просимо мінімум: id, ім'я та аватар. Ні пошти, ні серверів, ні друзів.
      scope: 'identify',
      state,
      prompt: 'none',
    });
    return `${DISCORD_API}/oauth2/authorize?${params.toString()}`;
  }

  /**
   * Обмін code на профіль Discord і видача токена гостя.
   * Повертає готову адресу для редіректу назад на сторінку посилання: токен
   * їде у hash (#guest=…), щоб не потрапити в логи сервера й історію запитів.
   */
  async handleCallback(code: string | undefined, state: string | undefined): Promise<string> {
    let shareToken = '';
    try {
      if (!code || !state) throw new BadRequestException('Discord не повернув код');

      const payload = this.jwt.verify<StatePayload>(state);
      if (payload.kind !== 'discord-state') throw new BadRequestException('Невірний state');
      shareToken = payload.shareToken;

      const profile = await this.exchange(code);
      const token = this.sign(profile.id);
      return `${this.appUrl}/shared/${encodeURIComponent(shareToken)}#guest=${encodeURIComponent(token)}`;
    } catch (e) {
      this.logger.warn(`Discord-логін не вдався: ${(e as Error).message}`);
      // Помилку показує сторінка гостя — редірект у будь-якому разі кращий за
      // голий JSON у вкладці, з якої користувач не знає, куди повертатись.
      const back = shareToken ? `/shared/${encodeURIComponent(shareToken)}` : '/';
      return `${this.appUrl}${back}#guest_error=1`;
    }
  }

  /** Токен → гість. Кидає 401, якщо токен чужий, протух або гостя видалили. */
  async verifyToken(token: string): Promise<GuestProfile> {
    let payload: GuestJwtPayload;
    try {
      payload = this.jwt.verify<GuestJwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Сесія гостя протухла — увійди знову');
    }
    if (payload.kind !== 'guest') throw new UnauthorizedException();

    const guest = await this.prisma.guest.findUnique({ where: { id: payload.sub } });
    if (!guest) throw new UnauthorizedException();
    return { id: guest.id, name: guest.name, avatarUrl: guest.avatarUrl };
  }

  private sign(guestId: string): string {
    return this.jwt.sign({ sub: guestId, kind: 'guest' } satisfies GuestJwtPayload, {
      expiresIn: GUEST_TOKEN_TTL,
    });
  }

  /** code → access_token → /users/@me → запис Guest (створення або оновлення). */
  private async exchange(code: string): Promise<GuestProfile> {
    const { data: tokenRes } = await axios.post<{ access_token: string }>(
      `${DISCORD_API}/oauth2/token`,
      new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.redirectUri,
      }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    );

    const { data: me } = await axios.get<{
      id: string;
      username: string;
      global_name?: string | null;
      avatar?: string | null;
    }>(`${DISCORD_API}/users/@me`, {
      headers: { Authorization: `Bearer ${tokenRes.access_token}` },
    });

    const name = (me.global_name || me.username || 'Гість').slice(0, 40);
    const avatarUrl = avatarUrlFor(me.id, me.avatar ?? null);

    // Ім'я та аватар оновлюємо на кожному вході — люди їх міняють, а ми
    // показуємо їх іншим гостям біля голосів.
    const guest = await this.prisma.guest.upsert({
      where: { discordId: me.id },
      create: { discordId: me.id, name, avatarUrl },
      update: { name, avatarUrl, lastLoginAt: new Date() },
    });
    return { id: guest.id, name: guest.name, avatarUrl: guest.avatarUrl };
  }
}

/** Аватар Discord: свій, а якщо не поставлений — дефолтний за формулою Discord. */
function avatarUrlFor(discordId: string, avatar: string | null): string | null {
  if (avatar) {
    return `https://cdn.discordapp.com/avatars/${discordId}/${avatar}.png?size=64`;
  }
  try {
    const index = Number((BigInt(discordId) >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
  } catch {
    return null;
  }
}
