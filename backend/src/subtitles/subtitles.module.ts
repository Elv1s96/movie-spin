import { Module } from '@nestjs/common';
import { SubtitlesController } from './subtitles.controller';
import { SubtitlesService } from './subtitles.service';
import { GeminiService } from './gemini.service';
import { SubtitleJobsService } from './subtitle-jobs.service';

@Module({
  controllers: [SubtitlesController],
  providers: [SubtitlesService, GeminiService, SubtitleJobsService],
})
export class SubtitlesModule {}
