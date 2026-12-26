import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { AccessService } from '../access/access.service';
import { DEFAULT_MODULES, MODULE_KEYS, ModuleKey } from '../access/modules';
import type { AuthUser } from '../auth/jwt.strategy';
import { CreateUserDto, UpdateUserDto } from './dto/admin.dto';

const USER_SELECT = {
  id: true,
  email: true,
  role: true,
  blocked: true,
  modules: true,
  createdAt: true,
} as const;

// Правила адмінки:
// - головного адміна (owner) не може змінити, заблокувати чи видалити ніхто;
//   єдине, що він може сам, — змінити власний пароль;
// - адмінів (admin) чіпає лише головний; він же дає й забирає адмінку;
// - звичайних юзерів ведуть і головний, і адміни.
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  listUsers() {
    return this.prisma.user.findMany({
      select: USER_SELECT,
      orderBy: { createdAt: 'asc' },
    });
  }

  async createUser(dto: CreateUserDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existing) throw new ConflictException('Email вже зареєстровано');

    return this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash: await bcrypt.hash(dto.password, 10),
        modules: dto.modules ?? DEFAULT_MODULES,
      },
      select: USER_SELECT,
    });
  }

  private async target(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: USER_SELECT,
    });
    if (!user) throw new NotFoundException('Користувача не знайдено');
    return user;
  }

  async updateUser(actor: AuthUser, id: string, dto: UpdateUserDto) {
    const target = await this.target(id);

    if (target.role === 'owner') {
      const onlyOwnPassword =
        actor.id === target.id &&
        dto.password !== undefined &&
        dto.blocked === undefined &&
        dto.modules === undefined &&
        dto.role === undefined;
      if (!onlyOwnPassword) {
        throw new ForbiddenException('Головного адміна змінювати не можна');
      }
    } else if (target.role === 'admin' && actor.role !== 'owner') {
      throw new ForbiddenException('Адмінів змінює лише головний адмін');
    }
    if (dto.role !== undefined && actor.role !== 'owner') {
      throw new ForbiddenException('Адмінку дає й забирає лише головний адмін');
    }

    const data: {
      passwordHash?: string;
      blocked?: boolean;
      modules?: ModuleKey[];
      role?: string;
    } = {};
    if (dto.password !== undefined) {
      data.passwordHash = await bcrypt.hash(dto.password, 10);
    }
    if (dto.blocked !== undefined) data.blocked = dto.blocked;
    // Зберігаємо в сталому порядку, щоб список не «стрибав» від кліків.
    if (dto.modules !== undefined) {
      data.modules = MODULE_KEYS.filter((k) => dto.modules!.includes(k));
    }
    if (dto.role !== undefined) data.role = dto.role;
    if (!Object.keys(data).length) {
      throw new BadRequestException('Нічого змінювати');
    }

    return this.prisma.user.update({
      where: { id },
      data,
      select: USER_SELECT,
    });
  }

  /** Видаляє юзера разом з усіма його даними (каскад у схемі). */
  async removeUser(actor: AuthUser, id: string) {
    const target = await this.target(id);
    if (target.role === 'owner') {
      throw new ForbiddenException('Головного адміна видалити не можна');
    }
    if (target.role === 'admin' && actor.role !== 'owner') {
      throw new ForbiddenException('Адмінів видаляє лише головний адмін');
    }
    await this.prisma.user.delete({ where: { id } });
    return { ok: true };
  }

  modules() {
    return this.access.settings();
  }

  setModuleForAll(key: string, forAll: boolean) {
    if (!MODULE_KEYS.includes(key as ModuleKey)) {
      throw new NotFoundException('Такого модуля немає');
    }
    return this.access.setForAll(key as ModuleKey, forAll);
  }
}
