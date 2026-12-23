import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from 'src/common/dto/pagination.dto';
import { MemberReportAction, MemberReportStatus } from '../user/entity/user-report.entity';

export const REPORT_STATUSES: MemberReportStatus[] = ['OPEN', 'ACTIONED', 'DISMISSED'];
export const REPORT_DECISIONS = ['DISMISS', 'WARN', 'SUSPEND', 'REMOVE'] as const;
export type ReportDecision = (typeof REPORT_DECISIONS)[number];

export class MemberReportsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: REPORT_STATUSES, description: 'Omit for all reports' })
  @IsOptional() @IsIn(REPORT_STATUSES)
  status?: MemberReportStatus;
}

export class DecideReportDto {
  @ApiProperty({ enum: REPORT_DECISIONS })
  @IsIn(REPORT_DECISIONS as unknown as string[])
  decision: ReportDecision;

  @ApiPropertyOptional({ maxLength: 1000, description: 'For admins only; the member never sees it' })
  @IsOptional() @IsString() @MaxLength(1000)
  note?: string;
}

export interface ReportedPerson {
  id: string;
  name: string;
  profileCode: string | null;
  email: string | null;
  state: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED' | 'DELETED' | 'ERASED';
}

export interface MemberReportView {
  id: string;
  reason: string;
  status: MemberReportStatus;
  actionTaken: MemberReportAction | null;
  adminNote: string | null;
  handledAt: Date | null;
  createdAt: Date;
  reporter: ReportedPerson;
  reported: ReportedPerson;
  /** Every report ever made about this member, this one included. */
  totalReportsAboutMember: number;
}
