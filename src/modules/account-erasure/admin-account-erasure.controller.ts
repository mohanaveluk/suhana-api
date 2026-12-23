import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ResponseDto } from 'src/common/dto/response.dto';
import { AccountErasureService } from './account-erasure.service';

/** Shows what the erasure job will do. There is deliberately no route that erases. */
@ApiTags('Admin - Account erasure')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
@Controller('admin/account-erasure')
export class AdminAccountErasureController {
  constructor(private readonly erasure: AccountErasureService) {}

  @Get()
  @ApiOperation({ summary: '[Admin] Deleted accounts: waiting, due, or held by an open report' })
  async overview() {
    return ResponseDto.success(await this.erasure.overview());
  }

  @Post('dry-run')
  @HttpCode(200)
  @ApiOperation({ summary: '[Admin] Count what the next run would erase. Changes nothing.' })
  async dryRun() {
    return ResponseDto.success(await this.erasure.run({ dryRun: true }));
  }
}
