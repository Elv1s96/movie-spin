import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { GuestAuthController } from './guest-auth.controller';
import { GuestAuthService } from './guest-auth.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET', 'dev-super-secret-change-me'),
      }),
    }),
  ],
  controllers: [GuestAuthController],
  providers: [GuestAuthService],
  // Сесії пропонування перевіряють токен гостя своїм гардом.
  exports: [GuestAuthService],
})
export class GuestAuthModule {}
