import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { WedocAiConfigDto, WedocService } from './wedoc.service';

@UseGuards(JwtAuthGuard)
@Controller('wedoc')
export class WedocController {
  constructor(private readonly wedocService: WedocService) {}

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
      history?: Array<{ role: string; content: string }>;
      useWorkspaceRag?: boolean;
      config?: WedocAiConfigDto;
    },
  ) {
    try {
      return await this.wedocService.chatWithWorkspace(user.id, workspace.id, body);
    } catch (err: any) {
      return { ok: false, error: err?.message || 'AI request failed.' };
    }
  }

  @HttpCode(HttpStatus.OK)
  @Post('lan-info')
  async getLanInfo() {
    return this.wedocService.getLanInfo();
  }
}
