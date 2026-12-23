import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailModule } from 'src/shared/email/email.module';
import { AuditModule } from '../audit/audit.module';
import { User } from '../user/entity/user.entity';
import { UserReport } from '../user/entity/user-report.entity';
import { AdminMemberReportsController } from './admin-member-reports.controller';
import { MemberReportsService } from './member-reports.service';

@Module({
  imports: [TypeOrmModule.forFeature([UserReport, User]), EmailModule, AuditModule],
  controllers: [AdminMemberReportsController],
  providers: [MemberReportsService],
})
export class MemberReportsModule {}
