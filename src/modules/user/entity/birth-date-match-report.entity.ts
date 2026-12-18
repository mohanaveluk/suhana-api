import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index,
} from 'typeorm';

/**
 * Saved AI birth-date reading for a pair of members (HoroscopeService.analyzeMatch), returned as
 * `birthDateMatchInfo` by GET /matches/user/:id. Saved so the score shown stays the same every time
 * instead of being regenerated (and coming out slightly different) after each API restart.
 *
 * The pair is stored in a fixed order (userOneId < userTwoId) so both members see the same reading.
 * `inputKey` is a hash of both members' birth details as sent to the AI: when either changes, the
 * key no longer matches and a new reading is generated. Profile edits to those details also mark
 * the member's rows inactive (MatchesService.invalidateHoroscopeCache). Rows are never deleted.
 * Created by migration 1784335100000-create-birth-date-match-reports.
 */
@Entity('birth_date_match_reports')
@Index('IDX_BIRTH_DATE_MATCH_PAIR', ['userOneId', 'userTwoId', 'inputKey', 'isActive'])
export class BirthDateMatchReport {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_one_id', length: 36 })
  userOneId: string;

  @Column({ name: 'user_two_id', length: 36 })
  userTwoId: string;

  @Column({ name: 'input_key', length: 64 })
  inputKey: string;

  @Column({ type: 'json' })
  report: Record<string, any>;

  @Column({ default: true, name: 'is_active' })
  isActive: boolean;

  @Column({ type: 'datetime', nullable: true, name: 'invalidated_at' })
  invalidatedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
