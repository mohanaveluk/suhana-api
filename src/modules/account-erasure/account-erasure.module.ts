import { Module } from '@nestjs/common';
import { CloudStorageService } from 'src/common/services/cloud-storage.service';
import { LogModule } from '../logger/log.module';
import { AccountErasureScheduler } from './account-erasure.scheduler';
import { AccountErasureService } from './account-erasure.service';
import { AdminAccountErasureController } from './admin-account-erasure.controller';

@Module({
  imports: [LogModule],
  controllers: [AdminAccountErasureController],
  providers: [AccountErasureService, AccountErasureScheduler, CloudStorageService],
})
export class AccountErasureModule {}
