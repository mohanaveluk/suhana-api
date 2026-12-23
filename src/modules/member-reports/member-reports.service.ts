import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { PaginatedResult } from 'src/common/dto/pagination.dto';
import { EmailService } from 'src/shared/email/email.service';
import { AuditEmitter } from '../audit/audit.emitter';
import { AuditEntityType } from '../audit/enums/audit-entity-type.enum';
import { AuditEventType } from '../audit/enums/audit-event-type.enum';
import { EmailType } from '../email-history/entity/email-history.entity';
import { RefreshToken } from '../user/entity/refresh-token.entity';
import { User } from '../user/entity/user.entity';
import { UserReport } from '../user/entity/user-report.entity';
import { MEMBER_REPORTED_EVENT } from '../user/member-reported.event';
import { newReportEmail, warningEmail } from './member-reports.emails';
import { DecideReportDto, MemberReportsQueryDto, MemberReportView, ReportedPerson } from './member-reports.dto';

const ADMIN_ROLES = ['admin', 'manager'];

@Injectable()
export class MemberReportsService {
  constructor(
    @InjectRepository(UserReport) private readonly reportRepo: Repository<UserReport>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private readonly dataSource: DataSource,
    private readonly emailService: EmailService,
    private readonly auditEmitter: AuditEmitter,
  ) {}

  async list(query: MemberReportsQueryDto): Promise<PaginatedResult<MemberReportView> & { openCount: number }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [reports, total] = await this.reportRepo.findAndCount({
      where: query.status ? { status: query.status } : {},
      order: { createdAt: query.status === 'OPEN' ? 'ASC' : 'DESC' }, // the longest-waiting open report first
      skip: (page - 1) * limit,
      take: limit,
    });
    const openCount = await this.reportRepo.count({ where: { status: 'OPEN' } });
    return Object.assign(new PaginatedResult(await this.toViews(reports), total, page, limit), { openCount });
  }

  /** One report, with every other report about the same member. */
  async detail(id: string): Promise<MemberReportView & { otherReports: MemberReportView[] }> {
    const report = await this.requireReport(id);
    const all = await this.reportRepo.find({
      where: { reportedUserId: report.reportedUserId },
      order: { createdAt: 'DESC' },
    });
    const views = await this.toViews(all);
    return { ...views.find((v) => v.id === id), otherReports: views.filter((v) => v.id !== id) };
  }

  /**
   * DISMISS closes this report. WARN, SUSPEND and REMOVE act on the member and close every open
   * report about them. REMOVE deletes the account; its data is erased after the retention period.
   */
  async decide(adminId: string, id: string, dto: DecideReportDto): Promise<MemberReportView> {
    const report = await this.requireReport(id);
    if (report.status !== 'OPEN') throw new ConflictException('This report has already been handled.');

    const member = await this.userRepo.findOne({ where: { id: report.reportedUserId }, relations: ['role'] });
    if (dto.decision !== 'DISMISS') {
      if (!member) throw new NotFoundException('This member’s account no longer exists. You can dismiss the report.');
      this.requireModeratable(adminId, member);
      if (member.is_deleted && dto.decision !== 'REMOVE') {
        throw new ConflictException('This member has already deleted their account. Choose Remove or Dismiss to close the report.');
      }
    }

    const now = new Date();
    await this.dataSource.transaction(async (manager) => {
      const closed = await manager.update(
        UserReport,
        dto.decision === 'DISMISS' ? { id, status: 'OPEN' } : { reportedUserId: report.reportedUserId, status: 'OPEN' },
        {
          status: dto.decision === 'DISMISS' ? 'DISMISSED' : 'ACTIONED',
          actionTaken: dto.decision === 'DISMISS' ? null : dto.decision,
          adminNote: dto.note?.trim() || null,
          handledBy: adminId,
          handledAt: now,
        },
      );
      if (!closed.affected) throw new ConflictException('This report has already been handled.');

      if (dto.decision === 'SUSPEND' || dto.decision === 'REMOVE') {
        await manager.update(User, { id: member.id }, {
          is_active: 0,
          suspended_at: member.suspended_at ?? now,
          ...(dto.decision === 'REMOVE' ? { is_deleted: true, deleted_at: member.deleted_at ?? now } : {}),
        });
        await manager.update(RefreshToken, { userId: member.id, isRevoked: false }, { isRevoked: true });
      }
    });

    this.auditEmitter.emit({
      eventType: AuditEventType.MEMBER_REPORT_HANDLED,
      entityType: AuditEntityType.REPORT,
      entityId: id,
      userId: adminId,
      newValue: { decision: dto.decision },
      description: 'Member report handled',
    });
    if (dto.decision === 'SUSPEND') this.auditAccount(AuditEventType.ACCOUNT_SUSPENDED, adminId, member.id);
    if (dto.decision === 'REMOVE') this.auditAccount(AuditEventType.ACCOUNT_DELETED, adminId, member.id);
    // Sent after the decision is saved. sendEmail never throws; a failed send is kept in email history.
    if (dto.decision === 'WARN') {
      await this.emailService.sendEmail({
        to: member.email,
        ...warningEmail(member.first_name),
        history: { emailType: EmailType.SYSTEM_NOTIFICATION, toUserId: member.id, createdBy: adminId },
      });
    }
    return (await this.toViews([await this.requireReport(id)]))[0];
  }

  async liftSuspension(adminId: string, userId: string): Promise<{ userId: string; suspended: false }> {
    const member = await this.userRepo.findOne({ where: { id: userId } });
    if (!member) throw new NotFoundException('Member not found');
    if (member.is_deleted) throw new ConflictException('This account is deleted and can’t be restored here.');
    if (!member.suspended_at) throw new ConflictException('This member isn’t suspended.');
    await this.userRepo.update({ id: userId }, { suspended_at: null, is_active: member.is_email_verified ? 1 : 0 });
    this.auditAccount(AuditEventType.ACCOUNT_UNSUSPENDED, adminId, userId);
    return { userId, suspended: false };
  }

  /** Tells the moderator about a new report. The email names nobody: details stay behind the admin sign-in. */
  @OnEvent(MEMBER_REPORTED_EVENT)
  async alertModerator(): Promise<void> {
    try {
      const to = process.env.MODERATION_EMAIL || process.env.ADMIN_EMAIL;
      if (!to) return;
      const open = await this.reportRepo.count({ where: { status: 'OPEN' } });
      await this.emailService.sendEmail({ to, ...newReportEmail(open, process.env.FRONTEND_URL) });
    } catch (err) {
      // The report itself is saved; a failed alert must not affect the member who reported.
      console.error('Report alert failed:', err instanceof Error ? err.message : err);
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private async requireReport(id: string): Promise<UserReport> {
    const report = await this.reportRepo.findOne({ where: { id } });
    if (!report) throw new NotFoundException('Report not found');
    return report;
  }

  private requireModeratable(adminId: string, member: User): void {
    if (member.id === adminId) throw new BadRequestException('You can’t act on your own account.');
    if (ADMIN_ROLES.includes(member.role?.name)) {
      throw new BadRequestException('This is an admin account. Remove its admin role first.');
    }
  }

  private auditAccount(eventType: AuditEventType, adminId: string, memberId: string): void {
    this.auditEmitter.emit({
      eventType,
      entityType: AuditEntityType.USER,
      entityId: memberId,
      userId: adminId,
      description: 'Changed by an admin from Member Reports',
    });
  }

  private async toViews(reports: UserReport[]): Promise<MemberReportView[]> {
    if (!reports.length) return [];
    const ids = [...new Set(reports.flatMap((r) => [r.reportedByUserId, r.reportedUserId]))];
    const users = new Map((await this.userRepo.find({ where: { id: In(ids) } })).map((u) => [u.id, u]));
    const counts: Array<{ id: string; n: string }> = await this.reportRepo
      .createQueryBuilder('r')
      .select('r.reportedUserId', 'id')
      .addSelect('COUNT(*)', 'n')
      .where('r.reportedUserId IN (:...ids)', { ids: reports.map((r) => r.reportedUserId) })
      .groupBy('r.reportedUserId')
      .getRawMany();
    const totals = new Map(counts.map((c) => [c.id, Number(c.n)]));

    return reports.map((r) => ({
      id: r.id,
      reason: r.reason,
      status: r.status,
      actionTaken: r.actionTaken ?? null,
      adminNote: r.adminNote ?? null,
      handledAt: r.handledAt ?? null,
      createdAt: r.createdAt,
      reporter: this.person(r.reportedByUserId, users.get(r.reportedByUserId)),
      reported: this.person(r.reportedUserId, users.get(r.reportedUserId)),
      totalReportsAboutMember: totals.get(r.reportedUserId) ?? 1,
    }));
  }

  private person(id: string, user?: User): ReportedPerson {
    if (!user) return { id, name: 'Erased member', profileCode: null, email: null, state: 'ERASED' };
    return {
      id,
      name: [user.first_name, user.last_name].filter(Boolean).join(' '),
      profileCode: user.profile?.profileCode ?? null,
      email: user.email,
      state: user.is_deleted ? 'DELETED' : user.suspended_at ? 'SUSPENDED' : Number(user.is_active) === 0 ? 'INACTIVE' : 'ACTIVE',
    };
  }
}
