import { Module } from '@nestjs/common';
import { PageModule } from '../page/page.module';
import { SpaceModule } from '../space/space.module';
import { WedocBrowserBridgeService } from './wedoc-browser-bridge.service';
import { WedocBrowserUseService } from './wedoc-browser-use.service';
import { WedocController } from './wedoc.controller';
import { WedocService } from './wedoc.service';
import { WedocSkillsService } from './wedoc-skills.service';
import { WedocWebResearchService } from './wedoc-web-research.service';

@Module({
  imports: [PageModule, SpaceModule],
  controllers: [WedocController],
  providers: [
    WedocService,
    WedocSkillsService,
    WedocWebResearchService,
    WedocBrowserBridgeService,
    WedocBrowserUseService,
  ],
  exports: [
    WedocService,
    WedocSkillsService,
    WedocWebResearchService,
    WedocBrowserBridgeService,
    WedocBrowserUseService,
  ],
})
export class WedocModule {}
