import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { accountErasureConfig } from './account-erasure.config';
import { AccountErasureService } from './account-erasure.service';

const FIRST_RUN_MS = 5 * 60 * 1000;
const INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Runs the erasure once a day inside the API, and soon after each start (servers that restart
 * often would otherwise never reach a full day). Several servers are fine: a database lock lets
 * only one work at a time, and a repeated run finds nothing left to do.
 */
@Injectable()
export class AccountErasureScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private first?: NodeJS.Timeout;
  private daily?: NodeJS.Timeout;

  constructor(
    private readonly erasure: AccountErasureService,
    private readonly logger: CustomLoggerService,
  ) {}

  onApplicationBootstrap(): void {
    if (!accountErasureConfig().enabled) return;
    // Not awaited anywhere, so tick() must never reject (an unhandled rejection stops the server).
    this.first = setTimeout(() => void this.tick(), FIRST_RUN_MS);
    this.daily = setInterval(() => void this.tick(), INTERVAL_MS);
    this.first.unref();
    this.daily.unref();
  }

  onApplicationShutdown(): void {
    clearTimeout(this.first);
    clearInterval(this.daily);
  }

  async tick(): Promise<void> {
    try {
      const r = await this.erasure.run({ dryRun: false });
      if (r.erased || r.failed) {
        this.logger.log(`Account erasure: ${r.erased} erased, ${r.failed} failed, ${r.due} were due`, AccountErasureScheduler.name);
      }
    } catch (err) {
      try {
        this.logger.error(`Account erasure run failed: ${err instanceof Error ? err.message : err}`, AccountErasureScheduler.name);
      } catch {
        // Nothing more to do; the next run tries again.
      }
    }
  }
}
