// horoscope/horoscope.module.ts
import { Module } from '@nestjs/common';
import { HoroscopeController } from './horoscope.controller';
import { HoroscopeService } from './horoscope.service';

@Module({
  controllers: [HoroscopeController],
  providers: [HoroscopeService],
  exports: [HoroscopeService], // Exporting HoroscopeService for use in other modules
})
export class HoroscopeModule {}