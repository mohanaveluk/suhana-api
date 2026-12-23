import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ResponseDto } from 'src/common/dto/response.dto';
import { DecideReportDto, MemberReportsQueryDto } from './member-reports.dto';
import { MemberReportsService } from './member-reports.service';

@ApiTags('Admin - Member reports')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
@Controller('admin/member-reports')
export class AdminMemberReportsController {
  constructor(private readonly reports: MemberReportsService) {}

  @Get()
  @ApiOperation({ summary: '[Admin] Reports members made about other members' })
  async list(@Query() query: MemberReportsQueryDto) {
    return ResponseDto.success(await this.reports.list(query));
  }

  @Get(':id')
  @ApiOperation({ summary: '[Admin] One report and the other reports about the same member' })
  async detail(@Param('id', new ParseUUIDPipe()) id: string) {
    return ResponseDto.success(await this.reports.detail(id));
  }

  @Post(':id/decision')
  @HttpCode(200)
  @ApiOperation({ summary: '[Admin] Dismiss the report, or warn, suspend or remove the member' })
  async decide(@Request() req: any, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: DecideReportDto) {
    return ResponseDto.updated(await this.reports.decide(req.user.id, id, dto), 'Report handled');
  }

  @Post('members/:userId/lift-suspension')
  @HttpCode(200)
  @ApiOperation({ summary: '[Admin] Let a suspended member back in' })
  async lift(@Request() req: any, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return ResponseDto.updated(await this.reports.liftSuspension(req.user.id, userId), 'Suspension lifted');
  }
}
