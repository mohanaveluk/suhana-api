import {
  Controller, Get, Post, Patch, Param, Body, Query,
  UseGuards, Request,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { MatchesService } from './matches.service';
import { GenerateMatchesDto, UpdateMatchStatusDto } from './dto/match.dto';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';

const REPORT_LANG_DOC =
  'Language of the AI report text (en, ta…). Defaults to the member\'s report language preference, then English. ' +
  'Scores never change; the response carries reportLanguage { language, translated, note, languages }.';

@ApiTags('matches')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('matches')
export class MatchesController {
  constructor(private readonly matchesService: MatchesService) {}

  @Post('generate')
  @ApiOperation({ summary: 'Generate AI-powered matches for the current user' })
  @ApiResponse({ status: 201, description: 'Matches generated' })
  generateMatches(@Request() req: any, @Body() dto: GenerateMatchesDto) {
    return this.matchesService.generateMatches(req.user.id, dto.count || 4);
  }

  @Get()
  @ApiOperation({ summary: 'Get all matches for the current user' })
  @ApiResponse({ status: 200, description: 'List of matches' })
  getMatches(@Request() req: any) {
    return this.matchesService.getMatches(req.user.id);
  }

  @Get('user/:matchUserId')
  @ApiOperation({ summary: 'Get all matches for the current user' })
  @ApiQuery({
    name: 'includeBirthDateMatch',
    required: false,
    type: Boolean,
    description:
      'Also return birthDateMatchInfo: an AI horoscope reading of the two birth dates (HoroscopeService.analyzeMatch). ' +
      'It is null when not requested, when a date of birth is missing, or when the AI call fails.',
  })
  @ApiQuery({ name: 'lang', required: false, description: REPORT_LANG_DOC })
  @ApiResponse({ status: 200, description: 'List of matches' })
  getMatcheByUser(
    @Request() req: any,
    @Param('matchUserId') matchUserId: string,
    @Query('includeBirthDateMatch') includeBirthDateMatch?: string,
    @Query('lang') lang?: string,
  ) {
    const include = includeBirthDateMatch === 'true' || includeBirthDateMatch === '1';
    return this.matchesService.getMatchesByUsers(req.user.id, matchUserId, include, lang);
  }

  @Get('userx/:matchUserId')
  @ApiOperation({ summary: 'Get all matches for the current user' })
  @ApiQuery({ name: 'lang', required: false, description: REPORT_LANG_DOC })
  @ApiResponse({ status: 200, description: 'List of matches' })
  getAIMatchesByUser(
    @Request() req: any,
    @Param('matchUserId') matchUserId: string,
    @Query('lang') lang?: string,
  ) {
    return this.matchesService.getAIMatchesByUsers(req.user.id, matchUserId, lang);
  }

  // Declared before ':id' so "compatibility" isn't captured as a match id.
  @Get('compatibility/:profileId')
  @ApiOperation({
    summary: 'Rule-based compatibility with one member',
    description:
      'Takes a **profile** id. Overall percentage, per-factor scores and badges from the same rules ' +
      'used for generated matches. Nothing is stored and no AI is called. ' +
      '404 when the member is unknown, inactive or blocked either way.',
  })
  @ApiResponse({ status: 200, description: '{ profileId, matchPercentage, breakdown: [{ key, label, score }], badges }' })
  getCompatibility(@Request() req: any, @Param('profileId') profileId: string) {
    return this.matchesService.getCompatibilityWithProfile(req.user.id, profileId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get match by ID' })
  @ApiResponse({ status: 200, description: 'Match details' })
  getMatchById(@Request() req: any, @Param('id') id: string) {
    return this.matchesService.getMatchById(id, req.user.id);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update match status (shortlist, interested, connected, skip, reconsider)' })
  @ApiResponse({ status: 200, description: 'Status updated' })
  updateStatus(@Param('id') id: string, @Body() dto: UpdateMatchStatusDto, @Request() req: any) {
    const domain = `${req.get('origin')}`; 
    return this.matchesService.updateStatus(id, dto.status, domain, req.user.id);
  }
}
