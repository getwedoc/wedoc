import { Body, Controller, HttpCode, HttpStatus, Post, Res, UseGuards } from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { WedocAiConfigDto, WedocService } from './wedoc.service';
import { WedocAiSkill, WedocSkillsService } from './wedoc-skills.service';
import { WedocWebResearchService } from './wedoc-web-research.service';

@UseGuards(JwtAuthGuard)
@Controller('wedoc')
export class WedocController {
  constructor(
    private readonly wedocService: WedocService,
    private readonly skillsService: WedocSkillsService,
    private readonly webResearchService: WedocWebResearchService,
  ) {}

  @HttpCode(HttpStatus.OK)
  @Post('graph')
  async getGraph(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    return this.wedocService.getWorkspaceGraph(user.id, workspace.id);
  }

  @HttpCode(HttpStatus.OK)
  @Post('ai/ollama-models')
  async listOllamaModels(@Body() body: { ollamaUrl?: string }) {
    return this.wedocService.listOllamaModels(body?.ollamaUrl);
  }

  @HttpCode(HttpStatus.OK)
  @Post('ai/chat')
  async aiChat(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body()
    body: {
      prompt: string;
      activePageId?: string;
      activePageSlug?: string;
      history?: Array<{ role: string; content: string }>;
      useWorkspaceRag?: boolean;
      allowBrowser?: boolean;
      enableTools?: boolean;
      browserContext?: { url?: string; title?: string; content?: string };
      config?: WedocAiConfigDto;
    },
  ) {
    try {
      return await this.wedocService.chatWithWorkspace(user, workspace.id, body);
    } catch (err: any) {
      return { ok: false, error: err?.message || 'AI request failed.' };
    }
  }

  @Post('ai/chat-stream')
  async aiChatStream(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body()
    body: {
      prompt: string;
      activePageId?: string;
      activePageSlug?: string;
      history?: Array<{ role: string; content: string }>;
      useWorkspaceRag?: boolean;
      allowBrowser?: boolean;
      enableTools?: boolean;
      browserContext?: { url?: string; title?: string; content?: string };
      config?: WedocAiConfigDto;
    },
    @Res() res: FastifyReply,
  ) {
    res.hijack();
    res.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const writeEvent = (eventName: string, data: any) => {
      if (res.raw.writableEnded) return;
      try {
        res.raw.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {}
    };

    try {
      await this.wedocService.chatWithWorkspace(user, workspace.id, {
        ...body,
        onEvent: (ev) => writeEvent(ev.type, ev.payload),
      });
    } catch (err: any) {
      writeEvent('error', { error: err?.message || 'AI request failed.' });
    } finally {
      if (!res.raw.writableEnded) {
        res.raw.end();
      }
    }
  }

  // Live Research Browser endpoints
  @HttpCode(HttpStatus.OK)
  @Post('browser/search')
  async browserSearch(@Body() body: { query: string; maxResults?: number }) {
    return this.webResearchService.webSearch(body?.query || '', body?.maxResults || 6);
  }

  @HttpCode(HttpStatus.OK)
  @Post('browser/fetch')
  async browserFetch(@Body() body: { url: string }) {
    return this.webResearchService.browseUrl(body?.url || '');
  }

  @HttpCode(HttpStatus.OK)
  @Post('browser/save-page')
  async browserSavePage(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body() body: { url: string; title?: string; spaceSlug?: string },
  ) {
    try {
      return await this.wedocService.saveWebPageToWedoc(user, workspace.id, body);
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Could not save page to WeDoc.' };
    }
  }

  // AI Skills Management endpoints
  @HttpCode(HttpStatus.OK)
  @Post('skills/list')
  async listSkills() {
    return { ok: true, skills: this.skillsService.listSkills() };
  }

  @HttpCode(HttpStatus.OK)
  @Post('skills/upsert')
  async upsertSkill(@Body() body: Partial<WedocAiSkill>) {
    const skill = this.skillsService.upsertSkill(body || {});
    return { ok: true, skill, skills: this.skillsService.listSkills() };
  }

  @HttpCode(HttpStatus.OK)
  @Post('skills/import')
  async importSkills(@Body() body: { content: string; fileName?: string }) {
    const res = this.skillsService.importFromContent(body?.content || '', body?.fileName);
    return { ...res, skills: this.skillsService.listSkills() };
  }

  @HttpCode(HttpStatus.OK)
  @Post('skills/toggle')
  async toggleSkill(@Body() body: { id: string; enabled?: boolean }) {
    const skill = this.skillsService.toggleSkill(body?.id, body?.enabled);
    return { ok: Boolean(skill), skill, skills: this.skillsService.listSkills() };
  }

  @HttpCode(HttpStatus.OK)
  @Post('skills/delete')
  async deleteSkill(@Body() body: { id: string }) {
    const res = this.skillsService.deleteSkill(body?.id);
    return { ...res, skills: this.skillsService.listSkills() };
  }

  @HttpCode(HttpStatus.OK)
  @Post('lan-info')
  async getLanInfo() {
    return this.wedocService.getLanInfo();
  }
}
