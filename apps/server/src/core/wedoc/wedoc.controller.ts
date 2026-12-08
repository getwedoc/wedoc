import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { FastifyReply } from 'fastify';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { WedocAiConfigDto, WedocService } from './wedoc.service';
import { WedocAiSkill, WedocSkillsService } from './wedoc-skills.service';
import { WedocWebResearchService } from './wedoc-web-research.service';
import { WedocBrowserUseService } from './wedoc-browser-use.service';
import { WedocChatSessionDto, WedocChatsService } from './wedoc-chats.service';
import { WedocSyncConfig, WedocSyncService } from './wedoc-sync.service';
import {
  BrowserBridgeResult,
  BrowserUseAction,
  WedocBrowserBridgeService,
} from './wedoc-browser-bridge.service';

@UseGuards(JwtAuthGuard)
@Controller('wedoc')
export class WedocController {
  constructor(
    private readonly wedocService: WedocService,
    private readonly skillsService: WedocSkillsService,
    private readonly webResearchService: WedocWebResearchService,
    private readonly browserBridge: WedocBrowserBridgeService,
    private readonly browserUseService: WedocBrowserUseService,
    private readonly chatsService: WedocChatsService,
    private readonly syncService: WedocSyncService,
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
      workMemory?: string;
      useWorkspaceRag?: boolean;
      allowBrowser?: boolean;
      liveBrowserAvailable?: boolean;
      enableTools?: boolean;
      browserContext?: { url?: string; title?: string; content?: string };
      attachedImages?: Array<{ viewUrl?: string; dataUrl?: string; mimeType?: string; name?: string }>;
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
      sessionId?: string;
      activePageId?: string;
      activePageSlug?: string;
      history?: Array<{ role: string; content: string }>;
      workMemory?: string;
      useWorkspaceRag?: boolean;
      allowBrowser?: boolean;
      liveBrowserAvailable?: boolean;
      enableTools?: boolean;
      browserContext?: { url?: string; title?: string; content?: string };
      attachedImages?: Array<{ viewUrl?: string; dataUrl?: string; mimeType?: string; name?: string }>;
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

  // Persistent SSE stream so WeDoc Desktop's embedded browser can receive live MCP browser-use commands
  @Get('browser/events')
  async browserEvents(@Res() res: FastifyReply) {
    res.hijack();
    res.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const clientId = `desktop-${crypto.randomUUID().slice(0, 8)}`;
    const sendEvt = (name: string, payload: any) => {
      if (res.raw.writableEnded) return;
      try {
        res.raw.write(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {}
    };

    sendEvt('connected', { clientId });
    const unregister = this.browserBridge.registerLiveClient(clientId, (cmd) => {
      sendEvt('browser_command', cmd);
    });

    const heartbeat = setInterval(() => {
      sendEvt('ping', { ts: Date.now() });
    }, 20000);

    res.raw.on('close', () => {
      clearInterval(heartbeat);
      unregister();
    });
  }

  // Receive execution results back from the live Chromium <webview>
  @HttpCode(HttpStatus.OK)
  @Post('browser/command-result')
  async browserCommandResult(
    @Body() body: { commandId: string; ok: boolean; data?: any; error?: string },
  ) {
    const resolved = this.browserBridge.resolveCommand(body?.commandId, {
      ok: Boolean(body?.ok),
      data: body?.data,
      error: body?.error,
    });
    return { ok: resolved };
  }

  // Execute a live browser-use command (used by MCP Server & automation clients)
  @HttpCode(HttpStatus.OK)
  @Post('browser/command')
  async browserCommand(
    @Body()
    body: {
      action: BrowserUseAction;
      args?: Record<string, any>;
    },
  ): Promise<BrowserBridgeResult> {
    if (!this.browserBridge.hasLiveClient()) {
      // Graceful fallback for navigate / extract when browser window isn't connected
      if (body?.action === 'navigate' && body?.args?.url) {
        const res = await this.webResearchService.browseUrl(String(body.args.url));
        return { ok: res.ok, data: res, error: res.error };
      }
      return {
        ok: false,
        error:
          'WeDoc Live Research Browser is not open yet. Open WeDoc.app (and open AI & MCP) to let MCP control the live browser.',
      };
    }
    return this.browserBridge.dispatchCommand({
      sessionId: 'mcp',
      action: body.action,
      args: body.args || {},
    });
  }

  // Live Research Browser endpoints
  @HttpCode(HttpStatus.OK)
  @Post('browser-use/status')
  async browserUseStatus() {
    return this.browserUseService.getStatus();
  }

  @HttpCode(HttpStatus.OK)
  @Post('browser-use/run')
  async browserUseRun(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body()
    body: {
      task: string;
      startUrl?: string;
      maxSteps?: number;
      timeoutSeconds?: number;
      history?: Array<{ role: string; content: string }>;
      workMemory?: string;
      visitedUrls?: Array<{ url: string; title?: string }>;
      activePageSlug?: string;
      config?: WedocAiConfigDto;
    },
  ) {
    const enabledSkills = this.skillsService.getEnabledSkills();
    const skillsContext = enabledSkills
      .slice(0, 6)
      .map((s) => `### ${s.name}\n${s.instructions.slice(0, 900)}`)
      .join('\n\n');
    const workspaceContext = await this.wedocService
      .getBriefResearchContext(user.id, workspace.id, body?.activePageSlug)
      .catch(() => '');
    const result = await this.browserUseService.runDeepResearch({
      task: body?.task || '',
      startUrl: body?.startUrl,
      maxSteps: body?.maxSteps,
      timeoutSeconds: body?.timeoutSeconds,
      history: body?.history,
      workMemory: body?.workMemory,
      visitedUrls: body?.visitedUrls,
      workspaceContext,
      config: body?.config,
      skillsContext,
    });
    if (result?.finalResult) {
      result.finalResult = await this.webResearchService
        .materializeMarkdownImages(result.finalResult)
        .catch(() => result.finalResult);
    }
    return result;
  }

  @Post('browser-use/run-stream')
  async browserUseRunStream(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body()
    body: {
      task: string;
      startUrl?: string;
      maxSteps?: number;
      timeoutSeconds?: number;
      history?: Array<{ role: string; content: string }>;
      workMemory?: string;
      visitedUrls?: Array<{ url: string; title?: string }>;
      activePageSlug?: string;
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

    const controller = new AbortController();
    res.raw.on('close', () => controller.abort());

    const sendEvt = (eventName: string, data: any) => {
      if (res.raw.writableEnded) return;
      try {
        res.raw.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {}
    };

    const enabledSkills = this.skillsService.getEnabledSkills();
    const skillsContext = enabledSkills
      .slice(0, 6)
      .map((s) => `### ${s.name}\n${s.instructions.slice(0, 900)}`)
      .join('\n\n');
    const workspaceContext = await this.wedocService
      .getBriefResearchContext(user.id, workspace.id, body?.activePageSlug)
      .catch(() => '');

    try {
      const doneRes = await this.browserUseService.runDeepResearch(
        {
          task: body?.task || '',
          startUrl: body?.startUrl,
          maxSteps: body?.maxSteps,
          timeoutSeconds: body?.timeoutSeconds,
          history: body?.history,
          workMemory: body?.workMemory,
          visitedUrls: body?.visitedUrls,
          workspaceContext,
          config: body?.config,
          skillsContext,
        },
        (ev) => {
          // Hold terminal 'done' so we can localize any external images before sending to chat!
          if (ev.event === 'done') return;
          sendEvt(ev.event, ev);
        },
        controller.signal,
      );
      if (doneRes?.ok) {
        const localized = doneRes.finalResult
          ? await this.webResearchService
              .materializeMarkdownImages(doneRes.finalResult)
              .catch(() => doneRes.finalResult)
          : 'Research completed.';
        sendEvt('done', {
          ...doneRes,
          event: 'done',
          finalResult: localized,
        });
      }
    } catch (err: any) {
      sendEvt('error', { error: err?.message || 'Deep research stream failed.' });
    } finally {
      if (!res.raw.writableEnded) {
        res.raw.end();
      }
    }
  }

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
  @Post('browser/media')
  async browserMedia(@Body() body: { url: string }) {
    return this.webResearchService.extractPageMedia(body?.url || '');
  }

  @HttpCode(HttpStatus.OK)
  @Post('browser/download')
  async browserDownload(
    @Body() body: { url: string; fileName?: string; subfolder?: string },
  ) {
    return this.webResearchService.downloadFileToWorkspace(
      body?.url || '',
      body?.fileName,
      body?.subfolder,
    );
  }

  @HttpCode(HttpStatus.OK)
  @Post('browser/screenshot')
  async browserScreenshot(
    @Body() body: { imageDataUrl?: string; url?: string; caption?: string },
  ) {
    if (body?.imageDataUrl) {
      return this.webResearchService.saveScreenshotDataUrl(
        body.imageDataUrl,
        body.caption || 'web-screenshot',
        body.url || '',
      );
    }
    if (!body?.url) {
      return { ok: false, error: 'Provide either imageDataUrl or a webpage url.' };
    }
    const shot = await this.browserUseService.captureHeadlessScreenshot(body.url);
    if (!shot.ok || !shot.image) {
      return { ok: false, error: shot.error || 'Could not capture screenshot.' };
    }
    return this.webResearchService.saveScreenshotDataUrl(
      shot.image,
      body.caption || new URL(body.url).hostname,
      body.url,
    );
  }

  @Get('image-proxy')
  async proxyExternalImage(
    @Query('url') url: string,
    @Res() res: FastifyReply,
  ) {
    if (!url || !/^https?:\/\//i.test(String(url).trim())) {
      res.code(400).send({ error: 'Valid http(s) image url query parameter is required.' });
      return;
    }
    const proxied = await this.webResearchService.fetchProxiedImage(String(url).trim());
    if (!proxied.ok || !proxied.buffer || !proxied.contentType) {
      res.code(502).send({ error: proxied.error || 'Could not load remote image.' });
      return;
    }
    res.header('Content-Type', proxied.contentType);
    res.header('Cache-Control', 'private, max-age=3600');
    res.header('X-Content-Type-Options', 'nosniff');
    if (proxied.contentType.includes('svg')) {
      res.header('Content-Security-Policy', "default-src 'none'; sandbox");
    }
    res.send(proxied.buffer);
  }

  @Get('media/:filename')
  async serveWorkspaceMedia(
    @Param('filename') filename: string,
    @Res() res: FastifyReply,
  ) {
    const filePath = this.webResearchService.resolveMediaFilePath(filename);
    if (!filePath) {
      res.code(404).send({ error: 'Media file not found' });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.avif': 'image/avif',
      '.bmp': 'image/bmp',
      '.pdf': 'application/pdf',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.txt': 'text/plain; charset=utf-8',
      '.csv': 'text/csv; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
    };
    const contentType = mimeMap[ext] || 'application/octet-stream';
    res.header('Content-Type', contentType);
    res.header('Cache-Control', 'private, max-age=3600');
    res.header('X-Content-Type-Options', 'nosniff');
    if (contentType === 'image/svg+xml') {
      res.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    res.send(fs.createReadStream(filePath));
  }

  @HttpCode(HttpStatus.OK)
  @Post('media/upload')
  async uploadWorkspaceMedia(
    @Body() body: { imageDataUrl: string; caption?: string; sourceUrl?: string; subfolder?: string },
  ) {
    if (!body?.imageDataUrl) {
      return { ok: false, error: 'imageDataUrl is required.' };
    }
    return this.webResearchService.saveScreenshotDataUrl(
      body.imageDataUrl,
      body.caption || 'image',
      body.sourceUrl || '',
      body.subfolder || 'Uploads',
    );
  }

  @HttpCode(HttpStatus.OK)
  @Post('media/crop-fit')
  async cropFitWorkspaceMedia(
    @Body()
    body: {
      src: string;
      aspectRatio?: string;
      crop?: { xPct?: number; yPct?: number; widthPct?: number; heightPct?: number };
      fitWidth?: number | 'full' | 'medium' | 'compact';
      caption?: string;
    },
  ) {
    return this.webResearchService.cropAndFitImage(body || { src: '' });
  }

  @HttpCode(HttpStatus.OK)
  @Post('media/insert-to-page')
  async insertImageToPage(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body()
    body: {
      pageSlugOrId?: string;
      imageUrl: string;
      alt?: string;
      width?: number | string;
      align?: 'left' | 'center' | 'right';
      caption?: string;
      spaceSlug?: string;
      pageTitle?: string;
    },
  ) {
    try {
      return await this.wedocService.insertImageIntoPage(user, workspace.id, body);
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Could not insert image into page.' };
    }
  }

  @HttpCode(HttpStatus.OK)
  @Post('browser/save-page')
  async browserSavePage(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body() body: { url: string; title?: string; content?: string; spaceSlug?: string },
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

  // Persistent Chat & Work History endpoints (per-workspace)
  @HttpCode(HttpStatus.OK)
  @Post('chats/list')
  async listChats(@AuthWorkspace() workspace: Workspace) {
    return { ok: true, sessions: this.chatsService.listSessions(workspace.id) };
  }

  @HttpCode(HttpStatus.OK)
  @Post('chats/save')
  async saveChat(
    @AuthWorkspace() workspace: Workspace,
    @Body() body: { session: WedocChatSessionDto },
  ) {
    return {
      ok: true,
      sessions: this.chatsService.saveSession(workspace.id, body?.session),
    };
  }

  @HttpCode(HttpStatus.OK)
  @Post('chats/delete')
  async deleteChat(
    @AuthWorkspace() workspace: Workspace,
    @Body() body: { id: string },
  ) {
    return {
      ok: true,
      sessions: this.chatsService.deleteSession(workspace.id, body?.id),
    };
  }

  @HttpCode(HttpStatus.OK)
  @Post('lan-info')
  async getLanInfo() {
    return this.wedocService.getLanInfo();
  }

  // Local Semantic Search (Ollama embeddings + offline hybrid vector fallback)
  @HttpCode(HttpStatus.OK)
  @Post('semantic/search')
  async semanticSearch(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body() body: { query: string; limit?: number; ollamaUrl?: string },
  ) {
    return this.wedocService.semanticSearchWorkspace(
      user.id,
      workspace.id,
      body?.query || '',
      body?.limit || 8,
      body?.ollamaUrl,
    );
  }

  @HttpCode(HttpStatus.OK)
  @Post('semantic/reindex')
  async semanticReindex(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body() body: { ollamaUrl?: string },
  ) {
    return this.wedocService.reindexWorkspaceSemantic(
      user.id,
      workspace.id,
      body?.ollamaUrl,
    );
  }

  // Cross-Device Workspace Sync (Folder Sync for iCloud/OneDrive/Dropbox + Git Remote Sync)
  @HttpCode(HttpStatus.OK)
  @Get('sync/status')
  async getSyncStatus(@AuthWorkspace() workspace: Workspace) {
    return { ok: true, config: this.syncService.getConfig(workspace.id) };
  }

  @HttpCode(HttpStatus.OK)
  @Post('sync/config')
  async saveSyncConfig(
    @AuthWorkspace() workspace: Workspace,
    @Body() body: Partial<WedocSyncConfig>,
  ) {
    return { ok: true, config: this.syncService.saveConfig(workspace.id, body || {}) };
  }

  @HttpCode(HttpStatus.OK)
  @Post('sync/run')
  async runSync(@AuthWorkspace() workspace: Workspace) {
    return this.syncService.runSync(workspace.id);
  }
}
