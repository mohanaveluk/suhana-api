import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';

/**
 * A saved translation of one AI report into one language, so each couple pays for one
 * translation per language they actually open, not one per view.
 *
 * `sourceType` + `sourceId` point at the English report it was made from
 * (horoscope_compatibility_reports / birth_date_match_reports). When birth details change,
 * those rows become inactive and a new English report (new id) is made, so a translation
 * of an outdated report is simply never looked up again. Scores are copied from the
 * English report, never translated.
 * Created by migration 1784335300000-report-languages.
 */
@Entity('ai_report_translations')
@Unique('UQ_AI_REPORT_TRANSLATION', ['sourceType', 'sourceId', 'language'])
export class AiReportTranslation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** horoscope | birth_date */
  @Column({ name: 'source_type', type: 'varchar', length: 20 })
  sourceType: string;

  @Column({ name: 'source_id', type: 'varchar', length: 36 })
  sourceId: string;

  @Column({ type: 'varchar', length: 10 })
  language: string;

  @Column({ type: 'json' })
  report: Record<string, any>;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 6 })
  createdAt: Date;
}
