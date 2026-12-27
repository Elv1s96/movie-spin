import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { WheelsModule } from './wheels/wheels.module';
import { MoviesModule } from './movies/movies.module';
import { GenresModule } from './genres/genres.module';
import { SuggestionsModule } from './suggestions/suggestions.module';
import { GuestAuthModule } from './guest-auth/guest-auth.module';
import { BingoModule } from './bingo/bingo.module';
import { SubtitlesModule } from './subtitles/subtitles.module';
import { CardsModule } from './cards/cards.module';
import { SongsModule } from './songs/songs.module';
import { AccessModule } from './access/access.module';
import { AdminModule } from './admin/admin.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // Роздаємо завантажені постери за адресою /uploads/<файл>.
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'uploads'),
      serveRoot: '/uploads',
    }),
    PrismaModule,
    AccessModule,
    AuthModule,
    AdminModule,
    WheelsModule,
    MoviesModule,
    GenresModule,
    SuggestionsModule,
    GuestAuthModule,
    BingoModule,
    SubtitlesModule,
    CardsModule,
    SongsModule,
  ],
})
export class AppModule {}
