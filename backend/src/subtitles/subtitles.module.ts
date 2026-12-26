import { Module } from '@nestjs/common';
import { SubtitlesController } from './subtitles.controller';
import { SubtitlesService } from './subtitles.service';
import { SubtitleJobsService } from './subtitle-jobs.service';
import { GeminiModule } from '../gemini/gemini.module';

@Module({
  imports: [GeminiModule],
  controllers: [SubtitlesController],
  providers: [SubtitlesService, SubtitleJobsService],
})
export class SubtitlesModule {}
