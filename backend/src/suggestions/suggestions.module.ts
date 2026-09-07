import { Module } from '@nestjs/common';
import { SuggestionsService } from './suggestions.service';
import { SuggestionsController } from './suggestions.controller';
import { PublicSuggestionsController } from './public-suggestions.controller';
import { GuestAuthModule } from '../guest-auth/guest-auth.module';

@Module({
  // Голосування спирається на токен гостя з Discord-логіну.
  imports: [GuestAuthModule],
  controllers: [SuggestionsController, PublicSuggestionsController],
  providers: [SuggestionsService],
  // MoviesModule домішує стан пропонування у відповідь публічного посилання.
  exports: [SuggestionsService],
})
export class SuggestionsModule {}
