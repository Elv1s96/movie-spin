import { Module } from '@nestjs/common';
import { GeminiModule } from '../gemini/gemini.module';
import { CardsController } from './cards.controller';
import { CardsService } from './cards.service';
import { CardsAutofillService } from './cards-autofill.service';
import { DictionaryService } from './dictionary.service';

@Module({
  imports: [GeminiModule],
  controllers: [CardsController],
  providers: [CardsService, CardsAutofillService, DictionaryService],
})
export class CardsModule {}
