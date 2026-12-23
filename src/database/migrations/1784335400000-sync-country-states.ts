import { MigrationInterface, QueryRunner } from 'typeorm';
import { syncCountryStates } from '../../modules/country/data/sync-country-states';

/**
 * Data only, no schema change: adds the countries and states listed in
 * modules/country/data/country-states.data.ts that are missing — in Dec 2026 that is the 50 US
 * states + DC (the United States had no states, so its State picker was empty).
 *
 * Idempotent: only inserts what is missing, never updates or deletes. When a country is added to
 * the data file later, add a new migration like this one (newer timestamp) so it runs on deploy.
 * down() removes nothing: members' profiles may already store these state names.
 */
export class SyncCountryStates1784335400000 implements MigrationInterface {
  name = 'SyncCountryStates1784335400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await syncCountryStates(queryRunner);
  }

  public async down(): Promise<void> {
    // Intentionally empty — see the note above.
  }
}
