import { Global, Module } from '@nestjs/common';
import { AccessService } from './access.service';
import { ModuleGuard } from './module.guard';

@Global()
@Module({
  providers: [AccessService, ModuleGuard],
  exports: [AccessService, ModuleGuard],
})
export class AccessModule {}
