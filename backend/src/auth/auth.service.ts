import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { AccessService } from '../access/access.service';
import type { Role } from '../access/modules';
import { LoginDto, RegisterDto } from './dto/auth.dto';
import type { AuthUser, JwtPayload } from './jwt.strategy';

type UserRow = {
  id: string;
  email: string;
  role: string;
  blocked: boolean;
  modules: string[];
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly access: AccessService,
  ) {}

  private toAuthUser(user: UserRow): AuthUser {
    return {
      id: user.id,
      email: user.email,
      role: user.role as Role,
      modules: this.access.effective(user),
    };
  }

  private sign(user: UserRow) {
    const token = this.jwt.sign({ sub: user.id, email: user.email });
    return { token, user: this.toAuthUser(user) };
  }

  /** Вміст токена → юзер; null, якщо токен гостьовий, юзера немає або він заблокований. */
  async userFromPayload(payload: JwtPayload): Promise<AuthUser | null> {
    // Гість — не користувач: у нього немає ні бібліотеки, ні коліс. Такий
    // токен сюди не пускаємо явно, не покладаючись на те, що sub не знайдеться.
    if (payload.kind || !payload.sub) return null;
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });
    if (!user || user.blocked) return null;
    return this.toAuthUser(user);
  }

  /** Заголовок Authorization → юзер, для маршрутів, де вхід необов'язковий. */
  async userFromHeader(header: string | undefined): Promise<AuthUser | null> {
    const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return null;
    try {
      return await this.userFromPayload(this.jwt.verify<JwtPayload>(token));
    } catch {
      return null;
    }
  }

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existing) throw new ConflictException('Email вже зареєстровано');

    // Роль і модулі беруться з дефолтів схеми: звичайний юзер із модулем «Кіно».
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.create({
      data: { email: dto.email, passwordHash },
    });
    return this.sign(user);
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (!user) throw new UnauthorizedException('Невірний email або пароль');

    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Невірний email або пароль');
    if (user.blocked) throw new ForbiddenException('Акаунт заблоковано');

    return this.sign(user);
  }
}
