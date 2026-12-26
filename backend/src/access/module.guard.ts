import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../auth/jwt.strategy';
import { REQUIRED_MODULE } from './require-module.decorator';
import type { ModuleKey } from './modules';

// Ставиться після JwtAuthGuard: той кладе в request.user уже пораховані
// модулі юзера (з урахуванням ролі й опції «для всіх»).
@Injectable()
export class ModuleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const key = this.reflector.getAllAndOverride<ModuleKey | undefined>(
      REQUIRED_MODULE,
      [ctx.getHandler(), ctx.getClass()],
    );
    if (!key) return true;
    const user = ctx.switchToHttp().getRequest().user as AuthUser | undefined;
    if (!user?.modules.includes(key)) {
      throw new ForbiddenException('Цей розділ вимкнено для вашого акаунта');
    }
    return true;
  }
}
