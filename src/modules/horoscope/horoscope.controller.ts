// horoscope/horoscope.controller.ts
import { Body, Controller, Post } from '@nestjs/common';
import { HoroscopeService } from './horoscope.service';
import { MatchHoroscopeDto } from './dto/match-horoscope.dto';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from 'src/common/decorators/public.decorator';

@ApiTags('horoscope')
@Controller('horoscope')
export class HoroscopeController {
  constructor(private readonly horoscopeService: HoroscopeService) {}

  @Public()
  @ApiOperation({ summary: 'Get horoscope match analysis for two individuals' })
  @ApiResponse({
    status: 200,
    description: 'Horoscope match analysis results',
  })
  @ApiParam({
    name: 'personA',
    description: 'Details of the first person for horoscope matching',
  })
  @ApiParam({
    name: 'personB',
    description: 'Details of the second person for horoscope matching',
  })
  @Post('match')
  async getMatch(@Body() dto: MatchHoroscopeDto) {
    return this.horoscopeService.analyzeMatch(dto);
  }
}