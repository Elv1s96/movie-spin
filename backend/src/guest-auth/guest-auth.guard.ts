import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { GuestAuthService, GuestProfile } from './guest-auth.service';

/**
 * Гард маршрутів голосування. Свій, а не passport-стратегія: гість — окрема
 * сутність від User, і плутати їх у request.user не варто. Профіль кладемо в
 * request.guest, звідки його дістає @CurrentGuest().
 */
@Injectable()
export class GuestAuthGuard implements CanActivate {
  constructor(private readonly guests: GuestAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { guest?: GuestProfile }>();
    const header = req.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw new UnauthorizedException('Спочатку увійди через Discord');
    }
    req.guest = await this.guests.verifyToken(token);
    return true;
  }
}
