// horoscope/horoscope.controller.ts
import { Body, Controller, Post } from '@nestjs/common';
import { HoroscopeService } from './horoscope.service';
import { MatchHoroscopeDto } from './dto/match-horoscope.dto';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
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
  // The request body: Swagger builds the form and sample from the DTO's @ApiProperty decorators.
  @ApiBody({ type: MatchHoroscopeDto, description: 'Details of the two individuals for horoscope matching' })
  @ApiResponse({
    status: 400,
    description: 'Invalid input data',
  })
  @ApiResponse({
    status: 500,
    description: 'Internal server error',
  })
  @Post('birth-date-match')
  async getBirthDateMatch(@Body() dto: MatchHoroscopeDto) {
    return this.horoscopeService.analyzeMatch(dto);
  }
}