import { Module } from '@nestjs/common';
import { GeminiService } from './gemini.service';

// Спільний доступ до Gemini API: один екземпляр сервісу на весь застосунок,
// щоб «відпочинок» моделей після лімітів був спільним для субтитрів і карток.
@Module({
  providers: [GeminiService],
  exports: [GeminiService],
})
export class GeminiModule {}
