import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { createHash } from 'crypto';

// Стандартний ThrottlerGuard рахує ліміт окремо для кожного маршруту. Нам
// потрібен спільний лічильник «записів з однієї IP» на всі маршрути Бінго —
// тож у ключі лишаємо тільки ім'я ліміту й IP, без класу та методу.
@Injectable()
export class BingoThrottlerGuard extends ThrottlerGuard {
  protected generateKey(
    _context: ExecutionContext,
    suffix: string,
    name: string,
  ): string {
    return createHash('sha256').update(`bingo-${name}-${suffix}`).digest('hex');
  }
}
