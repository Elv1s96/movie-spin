import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import type { ModuleKey, Role } from '../access/modules';

export interface JwtPayload {
  sub: string;
  email: string;
  /** Токени гостей (Discord-логін) підписані тим самим ключем, але з kind. */
  kind?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  /** Модулі, доступні юзеру зараз (роль і опція «для всіх» уже враховані). */
  modules: ModuleKey[];
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly auth: AuthService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('JWT_SECRET', 'dev-super-secret-change-me'),
    });
  }

  // Юзера читаємо з бази на кожен запит, тож зміна ролі, модулів чи
  // блокування діє одразу, без перевипуску токена.
  async validate(payload: JwtPayload): Promise<AuthUser> {
    const user = await this.auth.userFromPayload(payload);
    if (!user) throw new UnauthorizedException();
    return user;
  }
}
