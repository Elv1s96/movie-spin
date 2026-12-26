import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { AuthUser } from '../auth/jwt.strategy';
import { isAdminRole } from '../access/modules';

/** Після JwtAuthGuard: пускає лише головного адміна й адмінів. */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const user = ctx.switchToHttp().getRequest().user as AuthUser | undefined;
    if (!user || !isAdminRole(user.role)) {
      throw new ForbiddenException('Потрібні права адміна');
    }
    return true;
  }
}
