/** Days a deleted account is kept before it is erased. The website and app state the same number. */
export const DEFAULT_RETENTION_DAYS = 30;

export interface AccountErasureConfig {
  /** Real erasure runs only when ACCOUNT_ERASURE_ENABLED is exactly "true". */
  enabled: boolean;
  retentionDays: number;
  /** Most accounts erased in one run. */
  batchSize: number;
}

const wholeNumber = (value: string | undefined, fallback: number): number =>
  /^[1-9]\d{0,3}$/.test(value ?? '') ? Number(value) : fallback;

/** Read on every run, not at import, because .env files load after modules are imported. */
export function accountErasureConfig(env: NodeJS.ProcessEnv = process.env): AccountErasureConfig {
  return {
    enabled: env.ACCOUNT_ERASURE_ENABLED === 'true',
    retentionDays: wholeNumber(env.ACCOUNT_RETENTION_DAYS, DEFAULT_RETENTION_DAYS),
    batchSize: wholeNumber(env.ACCOUNT_ERASURE_BATCH, 20),
  };
}
