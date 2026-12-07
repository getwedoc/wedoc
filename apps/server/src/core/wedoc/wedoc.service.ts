import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import * as os from 'os';
import * as QRCode from 'qrcode';

export interface WedocAiConfigDto {
  provider?: 'ollama' | 'gemini' | 'anthropic' | 'openai';
  ollamaUrl?: string;
  ollamaModel?: string;
  geminiApiKey?: string;
  geminiModel?: string;
  anthropicApiKey?: string;
  anthropicModel?: string;
  openaiBaseUrl?: string;
  openaiApiKey?: string;
  openaiModel?: string;
}

@Injectable()
export class WedocService {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly spaceMemberRepo: SpaceMemberRepo,
  ) {}

  async getWorkspaceGraph(userId: string, workspaceId: string) {
    const userSpaceIds = this.spaceMemberRepo.getUserSpaceIdsQuery(userId);

    const spaces = await this.db
      .selectFrom('spaces')
      .select(['id', 'name', 'slug'])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('id', 'in', userSpaceIds)
      .execute();

    const spaceById = new Map(spaces.map((s) => [s.id, s]));
    const allowedSpaceIds = spaces.map((s) => s.id);

    if (allowedSpaceIds.length === 0) {
      return {
        spaces: [],
        nodes: [],
        edges: [],
        backlinksByPageId: {},
        unlinkedMentionsByPageId: {},
      };
    }

    const pages = await this.db
      .selectFrom('pages')
      .select([
        'id',
        'title',
        'slugId',
        'spaceId',
        'parentPageId',
        'textContent',
        'updatedAt',
      ])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('spaceId', 'in', allowedSpaceIds)
      .limit(500)
      .execute();

    const pageIds = pages.map((p) => p.id);
    const pageById = new Map(pages.map((p) => [p.id, p]));

    const backlinks =
      pageIds.length > 0
        ? await this.db
            .selectFrom('backlinks')
            .select(['sourcePageId', 'targetPageId'])
            .where('workspaceId', '=', workspaceId)
            .where('sourcePageId', 'in', pageIds)
            .where('targetPageId', 'in', pageIds)
            .execute()
        : [];

    const degree = new Map<string, number>();
    const edges: Array<{ source: string; target: string; kind: 'link' | 'parent' }> = [];
    const seenEdges = new Set<string>();
    const backlinksByPageId: Record<string, Array<{ id: string; title: string; slugId: string; spaceSlug: string }>> = {};
    const unlinkedMentionsByPageId: Record<string, Array<{ id: string; title: string; slugId: string; spaceSlug: string; snippet: string }>> = {};

    for (const p of pages) {
      degree.set(p.id, 0);
      backlinksByPageId[p.id] = [];
      unlinkedMentionsByPageId[p.id] = [];
    }

    // Explicit backlink edges
    for (const bl of backlinks) {
      if (bl.sourcePageId === bl.targetPageId) continue;
      const key = `${bl.sourcePageId}->${bl.targetPageId}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      edges.push({ source: bl.sourcePageId, target: bl.targetPageId, kind: 'link' });
      degree.set(bl.sourcePageId, (degree.get(bl.sourcePageId) || 0) + 1);
      degree.set(bl.targetPageId, (degree.get(bl.targetPageId) || 0) + 1);

      const src = pageById.get(bl.sourcePageId);
      if (src) {
        backlinksByPageId[bl.targetPageId]?.push({
          id: src.id,
          title: src.title || 'Untitled',
          slugId: src.slugId,
          spaceSlug: spaceById.get(src.spaceId)?.slug || '',
        });
      }
    }

    // Structural parent-child edges so hierarchical docs stay visually grouped
    for (const p of pages) {
      if (p.parentPageId && pageById.has(p.parentPageId) && p.parentPageId !== p.id) {
        const key = `${p.parentPageId}->${p.id}`;
        if (!seenEdges.has(key)) {
          seenEdges.add(key);
          edges.push({ source: p.parentPageId, target: p.id, kind: 'parent' });
          degree.set(p.parentPageId, (degree.get(p.parentPageId) || 0) + 1);
          degree.set(p.id, (degree.get(p.id) || 0) + 1);
        }
      }
    }

    // Detect plain-text unlinked mentions across pages
    for (const src of pages) {
      const txt = String(src.textContent || '');
      if (!txt) continue;
      const txtLower = txt.toLowerCase();
      for (const tgt of pages) {
        if (src.id === tgt.id) continue;
        if (seenEdges.has(`${src.id}->${tgt.id}`)) continue;
        const title = String(tgt.title || '').trim();
        if (title.length < 4) continue;
        const idx = txtLower.indexOf(title.toLowerCase());
        if (idx !== -1) {
          const start = Math.max(0, idx - 45);
          const end = Math.min(txt.length, idx + title.length + 75);
          unlinkedMentionsByPageId[tgt.id].push({
            id: src.id,
            title: src.title || 'Untitled',
            slugId: src.slugId,
            spaceSlug: spaceById.get(src.spaceId)?.slug || '',
            snippet: txt.slice(start, end).replace(/\s+/g, ' ').trim(),
          });
        }
      }
    }

    const nodes = pages.map((p) => {
      const sp = spaceById.get(p.spaceId);
      return {
        id: p.id,
        title: p.title || 'Untitled',
        slugId: p.slugId,
        spaceId: p.spaceId,
        spaceSlug: sp?.slug || '',
        spaceName: sp?.name || 'Space',
        excerpt: String(p.textContent || '').slice(0, 180),
        degree: degree.get(p.id) || 0,
      };
    });

    return {
      spaces,
      nodes,
      edges,
      backlinksByPageId,
      unlinkedMentionsByPageId,
    };
  }

  async listOllamaModels(ollamaUrl = 'http://localhost:11434') {
    const base = String(ollamaUrl || 'http://localhost:11434').replace(/\/+$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(`${base}/api/tags`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return { ok: false, models: [], error: `HTTP ${res.status}` };
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      return { ok: true, models: (data.models || []).map((m) => m.name) };
    } catch {
      clearTimeout(timer);
      return {
        ok: false,
        models: [],
        error: 'Ollama not reachable on localhost:11434. Start Ollama or choose Gemini, Claude, or OpenAI.',
      };
    }
  }

  async chatWithWorkspace(
    userId: string,
    workspaceId: string,
    params: {
      prompt: string;
      activePageId?: string;
      history?: Array<{ role: string; content: string }>;
      useWorkspaceRag?: boolean;
      config?: WedocAiConfigDto;
    },
  ) {
    const userSpaceIds = this.spaceMemberRepo.getUserSpaceIdsQuery(userId);
    const spaces = await this.db
      .selectFrom('spaces')
      .select(['id', 'name', 'slug'])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('id', 'in', userSpaceIds)
      .execute();

    const spaceById = new Map(spaces.map((s) => [s.id, s]));
    const allowedSpaceIds = spaces.map((s) => s.id);

    const pages =
      allowedSpaceIds.length > 0
        ? await this.db
            .selectFrom('pages')
            .select(['id', 'title', 'slugId', 'spaceId', 'textContent'])
            .where('workspaceId', '=', workspaceId)
            .where('deletedAt', 'is', null)
            .where('spaceId', 'in', allowedSpaceIds)
            .limit(250)
            .execute()
        : [];

    const sources: Array<{ id: string; title: string; slugId: string; spaceSlug: string }> = [];
    const contextSections: string[] = [];

    const activePage = params.activePageId
      ? pages.find((p) => p.id === params.activePageId)
      : undefined;
    if (activePage) {
      contextSections.push(
        `### Active Page: "${activePage.title || 'Untitled'}"\n${String(activePage.textContent || '').slice(0, 4000)}`,
      );
      sources.push({
        id: activePage.id,
        title: activePage.title || 'Untitled',
        slugId: activePage.slugId,
        spaceSlug: spaceById.get(activePage.spaceId)?.slug || '',
      });
    }

    if (params.useWorkspaceRag !== false) {
      const q = String(params.prompt || '').toLowerCase();
      const tokens = q.split(/\s+/).filter((t) => t.length > 2);
      const scored = pages
        .filter((p) => p.id !== activePage?.id)
        .map((p) => {
          const title = String(p.title || '').toLowerCase();
          const body = String(p.textContent || '').toLowerCase();
          let score = 0;
          for (const tok of tokens) {
            if (title.includes(tok)) score += 5;
            if (body.includes(tok)) score += 1.5;
          }
          return { p, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 4);

      for (const { p } of scored) {
        contextSections.push(
          `### Related Page: "${p.title || 'Untitled'}"\n${String(p.textContent || '').slice(0, 1500)}`,
        );
        sources.push({
          id: p.id,
          title: p.title || 'Untitled',
          slugId: p.slugId,
          spaceSlug: spaceById.get(p.spaceId)?.slug || '',
        });
      }
    }

    const systemPrompt = [
      'You are WeDoc AI, a precise, concise assistant embedded inside WeDoc.',
      'Use the workspace context below to answer accurately and reference relevant page titles clearly.',
      contextSections.length ? `\n--- WORKSPACE CONTEXT ---\n${contextSections.join('\n\n')}` : '',
    ].join('\n');

    const cfg = params.config || {};
    const provider = cfg.provider || 'ollama';
    const history = (params.history || []).slice(-6);
    let reply = '';

    if (provider === 'ollama') {
      const base = String(cfg.ollamaUrl || 'http://localhost:11434').replace(/\/+$/, '');
      const model = cfg.ollamaModel || 'llama3.2';
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            ...history,
            { role: 'user', content: params.prompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Ollama error (${res.status}): ensure Ollama is running and model "${model}" is pulled.`);
      const data = (await res.json()) as { message?: { content?: string } };
      reply = data.message?.content || '';
    } else if (provider === 'gemini') {
      if (!cfg.geminiApiKey) throw new Error('Enter your Google Gemini API key in Providers settings.');
      const model = cfg.geminiModel || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [
            ...history.map((m) => ({
              role: m.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: m.content }],
            })),
            { role: 'user', parts: [{ text: params.prompt }] },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Gemini API error (${res.status}).`);
      const data = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      reply = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    } else if (provider === 'anthropic') {
      if (!cfg.anthropicApiKey) throw new Error('Enter your Anthropic Claude API key in Providers settings.');
      const model = cfg.anthropicModel || 'claude-sonnet-4-5-20250929';
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.anthropicApiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 2048,
          system: systemPrompt,
          messages: [
            ...history.map((m) => ({
              role: m.role === 'assistant' ? 'assistant' : 'user',
              content: m.content,
            })),
            { role: 'user', content: params.prompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Anthropic API error (${res.status}).`);
      const data = (await res.json()) as { content?: Array<{ text?: string }> };
      reply = (data.content || []).map((c) => c.text || '').join('');
    } else if (provider === 'openai') {
      const base = String(cfg.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
      if (!cfg.openaiApiKey && base.includes('openai.com')) {
        throw new Error('Enter your OpenAI API key in Providers settings.');
      }
      const model = cfg.openaiModel || 'gpt-4o-mini';
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cfg.openaiApiKey) headers.Authorization = `Bearer ${cfg.openaiApiKey}`;
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            ...history,
            { role: 'user', content: params.prompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`OpenAI-compatible API error (${res.status}).`);
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      reply = data.choices?.[0]?.message?.content || '';
    }

    return { ok: true, reply, sources };
  }

  async getLanInfo() {
    const nets = os.networkInterfaces();
    const candidates: Array<{ ip: string; priority: number }> = [];
    for (const [name, addrs] of Object.entries(nets)) {
      for (const info of addrs || []) {
        if (info.family === 'IPv4' && !info.internal) {
          candidates.push({ ip: info.address, priority: name.startsWith('en') ? 0 : 1 });
        }
      }
    }
    candidates.sort((a, b) => a.priority - b.priority);
    const ip = candidates[0]?.ip || '127.0.0.1';
    const port = Number(process.env.PORT || 3000);
    const url = `http://${ip}:${port}`;
    const qrDataUrl = await QRCode.toDataURL(url, {
      width: 220,
      margin: 1,
      color: { dark: '#000000', light: '#ffffff' },
    });
    return { ip, port, url, qrDataUrl };
  }
}
