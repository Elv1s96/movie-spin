import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MODULE_KEYS, MODULES, ModuleKey, isAdminRole } from './modules';

/** Мінімум про юзера, потрібний для рішення про доступ. */
export interface AccessSubject {
  role: string;
  blocked: boolean;
  modules: string[];
}

// Єдине місце, де вирішується «чи має цей юзер модуль». Опції forAll тримаємо
// в пам'яті: їх читає кожен запит, а міняє лише адмінка (бекенд один).
@Injectable()
export class AccessService implements OnModuleInit {
  private forAll = new Set<string>();

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.reload();
  }

  private async reload() {
    const rows = await this.prisma.moduleSetting.findMany({
      where: { forAll: true },
    });
    this.forAll = new Set(rows.map((r) => r.key));
  }

  isForAll(key: ModuleKey): boolean {
    return this.forAll.has(key);
  }

  /** Модулі, якими юзер реально може користуватись. */
  effective(user: AccessSubject): ModuleKey[] {
    if (user.blocked) return [];
    if (isAdminRole(user.role)) return [...MODULE_KEYS];
    return MODULE_KEYS.filter(
      (k) => this.forAll.has(k) || user.modules.includes(k),
    );
  }

  has(user: AccessSubject, key: ModuleKey): boolean {
    return this.effective(user).includes(key);
  }

  settings() {
    return MODULES.map((m) => ({ ...m, forAll: this.forAll.has(m.key) }));
  }

  async setForAll(key: ModuleKey, forAll: boolean) {
    await this.prisma.moduleSetting.upsert({
      where: { key },
      create: { key, forAll },
      update: { forAll },
    });
    await this.reload();
    return this.settings();
  }
}
