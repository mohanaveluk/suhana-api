import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

export type MemberReportStatus = 'OPEN' | 'ACTIONED' | 'DISMISSED';
export type MemberReportAction = 'WARN' | 'SUSPEND' | 'REMOVE';

@Entity('user_reports')
export class UserReport {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  reportedByUserId: string;

  @Column()
  reportedUserId: string;

  @Column({ type: 'text' })
  reason: string;

  @CreateDateColumn()
  createdAt: Date;

  /** OPEN until an admin decides, then ACTIONED or DISMISSED. */
  @Column({ type: 'varchar', length: 16, default: 'OPEN' })
  status: MemberReportStatus;

  /** What the admin did: WARN, SUSPEND or REMOVE. Null for open and dismissed reports. */
  @Column({ type: 'varchar', length: 16, name: 'action_taken', nullable: true, default: null })
  actionTaken: MemberReportAction | null;

  @Column({ type: 'varchar', length: 1000, name: 'admin_note', nullable: true, default: null })
  adminNote: string | null;

  @Column({ type: 'varchar', length: 36, name: 'handled_by', nullable: true, default: null })
  handledBy: string | null;

  @Column({ type: 'datetime', name: 'handled_at', nullable: true, default: null })
  handledAt: Date | null;
}
