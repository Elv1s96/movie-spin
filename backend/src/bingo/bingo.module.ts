import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { BingoService } from './bingo.service';
import { PublicBingoController } from './public-bingo.controller';
import {
  BINGO_CREATE_LIMIT,
  BINGO_MARK_LIMIT,
  BINGO_THROTTLE_CREATE,
  BINGO_THROTTLE_MARK,
  BINGO_THROTTLE_WRITE,
  BINGO_WRITE_LIMIT,
} from './bingo-throttle';

@Module({
  imports: [
    // Гард підключено лише на PublicBingoController (не через APP_GUARD),
    // тож решту API ці ліміти не зачіпають. Лічильники в пам'яті процесу —
    // бекенд один, для такого масштабу Redis не потрібен.
    ThrottlerModule.forRoot([
      { name: BINGO_THROTTLE_CREATE, ...BINGO_CREATE_LIMIT },
      { name: BINGO_THROTTLE_WRITE, ...BINGO_WRITE_LIMIT },
      { name: BINGO_THROTTLE_MARK, ...BINGO_MARK_LIMIT },
    ]),
  ],
  controllers: [PublicBingoController],
  providers: [BingoService],
})
export class BingoModule {}
