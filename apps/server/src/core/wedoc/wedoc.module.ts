import { Module } from '@nestjs/common';
import { WedocController } from './wedoc.controller';
import { WedocService } from './wedoc.service';

@Module({
  controllers: [WedocController],
  providers: [WedocService],
  exports: [WedocService],
})
export class WedocModule {}
