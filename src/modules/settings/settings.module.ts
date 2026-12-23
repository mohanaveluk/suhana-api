import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';
import { UserSettings } from './entity/user-settings.entity';
import { UserPreferences } from './entity/user-preferences.entity';
import { UserPreferencesController } from './user-preferences.controller';
import { UserPreferencesService } from './user-preferences.service';
import { User } from '../user/entity/user.entity';
import { AuditModule } from '../audit/audit.module';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';

@Module({
  imports: [TypeOrmModule.forFeature([UserSettings, UserPreferences, User]), AuditModule],
  // UserPreferencesController first: its 'settings/me/preferences' must not be shadowed.
  controllers: [UserPreferencesController, SettingsController],
  providers: [SettingsService, UserPreferencesService, JwtAuthGuard],
  exports: [SettingsService, UserPreferencesService],
})
export class SettingsModule {}
