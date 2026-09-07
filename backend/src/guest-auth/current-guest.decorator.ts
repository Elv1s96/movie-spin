import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { GuestProfile } from './guest-auth.service';

/** Профіль гостя, покладений GuestAuthGuard. */
export const CurrentGuest = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): GuestProfile => {
    const req = ctx.switchToHttp().getRequest<Request & { guest: GuestProfile }>();
    return req.guest;
  },
);
