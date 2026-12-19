import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import Anthropic from '@anthropic-ai/sdk';
import { MatchesController } from './matches.controller';
import { MatchesService } from './matches.service';
import { AiReportTranslation, BirthDateMatchReport, HoroscopeCompatibilityReport, Match, Profile, User, UserSubscription } from '../user/entity';
import { UserPreferences } from '../settings/entity/user-preferences.entity';
import { ReportTranslationService } from './report-translation.service';
import { Interest } from '../interests/entity/interest.entity';
import { InterestsModule } from '../interests/interests.module';
import { EmailModule } from 'src/shared/email/email.module';
import { LogModule } from '../logger/log.module';
import { AuditModule } from '../audit/audit.module';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { HoroscopeModule } from '../horoscope/horoscope.module';
import { AiTextService } from 'src/shared/ai/ai-text.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Match, User, Profile, Interest, UserSubscription, HoroscopeCompatibilityReport, BirthDateMatchReport, AiReportTranslation, UserPreferences]),
    InterestsModule,
    EmailModule,
    LogModule,
    AuditModule,
    ConfigModule,
    HoroscopeModule,
  ],
  controllers: [MatchesController],
  providers: [
    MatchesService,
    AiTextService,
    ReportTranslationService,
    {
      provide: Anthropic,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) =>
        new Anthropic({ apiKey: configService.get<string>('CLAUDE_API_KEY') }),
    },
  ],
  exports: [MatchesService],
})
export class MatchesModule {}
