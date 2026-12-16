import { Body, Controller, Get, Patch, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { AllowProviderAccounts } from 'src/common/decorators/allow-provider-accounts.decorator';
import { UserPreferencesService } from './user-preferences.service';
import { PreferencesResponseDto, UpdatePreferencesDto } from './dto/preferences.dto';

/**
 * GET/PATCH /api/v1/settings/me/preferences — the signed-in user's own appearance
 * preferences. User-level (one Aurora identity), so business-only provider accounts
 * may use it too.
 */
@ApiTags('settings')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@AllowProviderAccounts()
@Controller('settings/me/preferences')
export class UserPreferencesController {
  constructor(private readonly preferences: UserPreferencesService) {}

  @Get()
  @ApiOperation({ summary: 'Get my appearance preferences (defaults when never saved)' })
  @ApiResponse({ status: 200, type: PreferencesResponseDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  get(@Request() req: any): Promise<PreferencesResponseDto> {
    return this.preferences.get(req.user.id);
  }

  @Patch()
  @ApiOperation({ summary: 'Update my appearance preferences (partial)' })
  @ApiResponse({ status: 200, type: PreferencesResponseDto })
  @ApiResponse({ status: 400, description: 'Unknown theme id or appearance mode' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  update(@Request() req: any, @Body() dto: UpdatePreferencesDto): Promise<PreferencesResponseDto> {
    return this.preferences.update(req.user.id, dto);
  }
}
