import { SetMetadata } from '@nestjs/common';
import type { ModuleKey } from './modules';

export const REQUIRED_MODULE = 'requiredModule';

/** Маршрути контролера доступні лише тим, кому ввімкнено цей модуль. */
export const RequireModule = (key: ModuleKey) =>
  SetMetadata(REQUIRED_MODULE, key);
