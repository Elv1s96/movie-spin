import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { AuthService } from '../auth/auth.service';

// Створення дошки Бінго. Поки модуль «для всіх» — пускаємо будь-кого, як і
// раніше. Інакше потрібен вхід і ввімкнений модуль «Бінго».
@Injectable()
export class BingoCreateGuard implements CanActivate {
  constructor(
    private readonly access: AccessService,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.access.isForAll('bingo')) return true;
    const req = ctx.switchToHttp().getRequest();
    const user = await this.auth.userFromHeader(req.headers?.authorization);
    if (!user?.modules.includes('bingo')) {
      throw new ForbiddenException(
        'Створювати дошки Бінго можуть лише користувачі з увімкненим модулем',
      );
    }
    return true;
  }
}
