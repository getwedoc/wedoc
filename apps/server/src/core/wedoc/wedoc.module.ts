import { Module } from '@nestjs/common';
import { PageModule } from '../page/page.module';
import { SpaceModule } from '../space/space.module';
import { WedocController } from './wedoc.controller';
import { WedocService } from './wedoc.service';
import { WedocSkillsService } from './wedoc-skills.service';
import { WedocWebResearchService } from './wedoc-web-research.service';

@Module({
  imports: [PageModule, SpaceModule],
  controllers: [WedocController],
  providers: [WedocService, WedocSkillsService, WedocWebResearchService],
  exports: [WedocService, WedocSkillsService, WedocWebResearchService],
})
export class WedocModule {}
