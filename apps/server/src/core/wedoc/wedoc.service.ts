import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { User } from '@docmost/db/types/entity.types';
import * as os from 'os';
import * as QRCode from 'qrcode';
import { PageService } from '../page/services/page.service';
import { SpaceService } from '../space/services/space.service';
import { WedocBrowserBridgeService, BrowserUseAction } from './wedoc-browser-bridge.service';
import { WedocBrowserUseService } from './wedoc-browser-use.service';
import { WedocAiSkill, WedocSkillsService } from './wedoc-skills.service';
import { WedocSemanticSearchService } from './wedoc-semantic-search.service';
import { WedocWebResearchService } from './wedoc-web-research.service';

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

export interface WedocAgentActionRecord {
  id: string;
  tool: string;
  args: Record<string, any>;
  ok: boolean;
  summary: string;
  navigateTo?: string;
  mutated?: 'space' | 'page' | 'workspace';
  clientAction?: {
    type: 'create_workspace';
    name: string;
    parentDir?: string;
    switchImmediately?: boolean;
  };
}

export interface WedocAgentStreamEvent {
  type:
    | 'status'
    | 'browser'
    | 'browser_command'
    | 'browser_frame'
    | 'browser_log'
    | 'tool_start'
    | 'tool_result'
    | 'done'
    | 'error';
  payload: Record<string, any>;
}

interface AgentToolSchema {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string; enum?: string[] }>;
    required?: string[];
  };
}

const AGENT_TOOLS: AgentToolSchema[] = [
  {
    name: 'get_workspace_info',
    description: 'Get active WeDoc workspace overview, space count, and page count.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'list_spaces',
    description: 'List all spaces (folders) in the current WeDoc workspace with their IDs and slugs.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'create_space',
    description: 'Create a new Space (folder) inside the active WeDoc workspace.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Display name of the new space/folder.' },
        slug: { type: 'string', description: 'Optional short alphanumeric slug.' },
        description: { type: 'string', description: 'Optional description of the space.' },
      },
      required: ['name'],
    },
  },
  {
    name: 'update_space',
    description: 'Rename or update description of an existing Space.',
    parameters: {
      type: 'object',
      properties: {
        spaceIdOrSlug: { type: 'string', description: 'Target space slug, name, or UUID.' },
        name: { type: 'string', description: 'New display name.' },
        description: { type: 'string', description: 'New description.' },
      },
      required: ['spaceIdOrSlug'],
    },
  },
  {
    name: 'delete_space',
    description:
      'Move an existing Space to Trash ONLY when the user has explicitly granted permission (requires confirmDelete: true).',
    parameters: {
      type: 'object',
      properties: {
        spaceIdOrSlug: { type: 'string', description: 'Target space slug, name, or UUID.' },
        confirmDelete: {
          type: 'boolean',
          description: 'Must be true ONLY if the user explicitly asked to delete this Space.',
        },
      },
      required: ['spaceIdOrSlug'],
    },
  },
  {
    name: 'list_pages',
    description: 'List pages in the workspace or inside a specific Space.',
    parameters: {
      type: 'object',
      properties: {
        spaceSlug: { type: 'string', description: 'Optional space slug or name filter.' },
        limit: { type: 'number', description: 'Max pages to return (default 40).' },
      },
    },
  },
  {
    name: 'search_pages',
    description: 'Search across WeDoc page titles and document bodies.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords to search.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_page',
    description: 'Read the full text, title, space, and backlinks of an existing WeDoc page.',
    parameters: {
      type: 'object',
      properties: {
        pageIdOrSlug: { type: 'string', description: 'Page slugId, UUID, or exact title.' },
      },
      required: ['pageIdOrSlug'],
    },
  },
  {
    name: 'create_page',
    description:
      'Create a new rich-formatted WeDoc page inside a Space using Markdown content (headings, lists, tables, code blocks, links).',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Title of the new page.' },
        spaceSlug: {
          type: 'string',
          description: 'Target space slug or name (defaults to first available space if omitted).',
        },
        contentMarkdown: {
          type: 'string',
          description: 'Rich Markdown body content for the new page.',
        },
        parentPageId: {
          type: 'string',
          description: 'Optional parent page UUID or slugId to nest under.',
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_page',
    description:
      'Add to or edit an existing WeDoc page safely. ALWAYS defaults to operation: "append" so previous user writing is preserved. NEVER use "replace" unless the user explicitly asked to overwrite/clear the page (requires confirmOverwrite: true).',
    parameters: {
      type: 'object',
      properties: {
        pageIdOrSlug: { type: 'string', description: 'Page slugId, UUID, or exact title.' },
        title: { type: 'string', description: 'Optional new page title.' },
        contentMarkdown: {
          type: 'string',
          description: 'Markdown content to append or write into the page.',
        },
        operation: {
          type: 'string',
          description: 'How to apply contentMarkdown: append (default, safe), prepend, or replace (requires confirmOverwrite: true).',
          enum: ['append', 'prepend', 'replace'],
        },
        confirmOverwrite: {
          type: 'boolean',
          description: 'Set true ONLY if the user explicitly asked to clear/overwrite existing content on this page.',
        },
      },
      required: ['pageIdOrSlug'],
    },
  },
  {
    name: 'move_page',
    description: 'Move an existing page to a different Space.',
    parameters: {
      type: 'object',
      properties: {
        pageIdOrSlug: { type: 'string', description: 'Page slugId, UUID, or title.' },
        targetSpaceSlug: { type: 'string', description: 'Destination space slug or name.' },
      },
      required: ['pageIdOrSlug', 'targetSpaceSlug'],
    },
  },
  {
    name: 'delete_page',
    description:
      'Move a page to Trash ONLY when the user has explicitly granted permission (requires confirmDelete: true).',
    parameters: {
      type: 'object',
      properties: {
        pageIdOrSlug: { type: 'string', description: 'Page slugId, UUID, or title.' },
        confirmDelete: {
          type: 'boolean',
          description: 'Must be true ONLY if the user explicitly asked to delete this page.',
        },
      },
      required: ['pageIdOrSlug'],
    },
  },
  {
    name: 'create_workspace',
    description:
      'Create a brand-new isolated local WeDoc workspace saved in a local folder with the chosen name.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Name for the new workspace (and its local folder).' },
        parentDir: {
          type: 'string',
          description: 'Optional parent directory path (defaults to user workspaces folder).',
        },
        switchImmediately: {
          type: 'boolean',
          description: 'Whether to switch into the new workspace right away (default true).',
        },
      },
      required: ['name'],
    },
  },
  {
    name: 'deep_web_research',
    description:
      'PRIMARY WEB BROWSER TOOL (powered by browser-use 1.0 ultrafast Chrome): Launches a real human-like Chrome browser with persistent profile, built-in zero-wall search(), real clicking/typing/scrolling (bu.click, bu.type, bu.state), live frame streaming in the WeDoc Browser panel, and extract_images(). ALWAYS prefer this tool for web research, browsing websites, gathering live facts, and finding real viewable image URLs.',
    parameters: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          description: 'Detailed research or browsing goal for the autonomous browser-use agent.',
        },
        startUrl: {
          type: 'string',
          description: 'Optional starting https:// URL.',
        },
        maxSteps: {
          type: 'number',
          description: 'Maximum browser steps (default 12, max 15).',
        },
      },
      required: ['task'],
    },
  },
  {
    name: 'web_search',
    description:
      'Search the live web using open search APIs (Wikipedia, academic OpenAlex papers, web articles) to discover URLs to inspect.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Web search query.' },
        maxResults: { type: 'number', description: 'Number of results (1-8, default 5).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'browser_navigate',
    description:
      'Open ANY live website URL inside the real Chromium WeDoc Browser (renders JavaScript, SPAs, docs, apps) and return numbered interactive elements [1]..[65] + visible page text.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full https:// or http:// URL to open.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_click',
    description:
      'Click an interactive element [index] on the live webpage like a human (with visible animated AI cursor) and return the updated page elements & text.',
    parameters: {
      type: 'object',
      properties: {
        index: { type: 'number', description: 'Numeric element index [1..65] from the latest browser snapshot.' },
      },
      required: ['index'],
    },
  },
  {
    name: 'browser_type',
    description:
      'Focus an input/search box [index] on the live webpage, type text like a human, optionally press Enter to search/submit, and return the updated page state.',
    parameters: {
      type: 'object',
      properties: {
        index: { type: 'number', description: 'Numeric input/textarea element index from the latest browser snapshot.' },
        text: { type: 'string', description: 'Text to type into the field.' },
        pressEnter: { type: 'boolean', description: 'Press Enter / submit form after typing (default false).' },
      },
      required: ['index', 'text'],
    },
  },
  {
    name: 'browser_scroll',
    description:
      'Scroll the live webpage down or up like a human to read more content and reveal additional interactive elements.',
    parameters: {
      type: 'object',
      properties: {
        direction: { type: 'string', description: 'Scroll direction: down or up.', enum: ['down', 'up'] },
        pages: { type: 'number', description: 'Viewport heights to scroll (default 0.85).' },
      },
      required: ['direction'],
    },
  },
  {
    name: 'browser_press_key',
    description: 'Press a keyboard key (Enter, Escape, Tab, ArrowDown, ArrowUp) on the live browser page.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key name (e.g. Enter, Escape, Tab).' },
      },
      required: ['key'],
    },
  },
  {
    name: 'browser_back',
    description: 'Navigate back to the previous page in the live browser.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'browser_inspect',
    description:
      'Inspect the currently open live browser page (URL, title, scroll %, visible text, and numbered interactive elements [1]..[65]).',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'browser_extract',
    description:
      'Extract complete live JavaScript-rendered text, headings, and links from the currently open browser page.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'take_web_screenshot',
    description:
      'Capture a viewable PNG screenshot of the currently open Edge Browser tab (or a specific webpage URL) and save it into the user workspace Screenshots folder so it can be viewed directly in Chat or embedded in a page.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Optional full https:// URL to capture. Omit to screenshot the user currently open browser tab.',
        },
        caption: { type: 'string', description: 'Short descriptive label for the screenshot.' },
      },
      required: [],
    },
  },
  {
    name: 'download_web_file',
    description:
      'Download any file from the internet (PDF, image, CSV, ZIP, video, audio, dataset) directly into the user active local WeDoc workspace Downloads folder.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Direct file URL to download.' },
        fileName: { type: 'string', description: 'Optional friendly filename.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'find_web_images',
    description:
      'Search Wikipedia, Wikimedia Commons, and Openverse for relevant images, automatically verify and localize them into /api/wedoc/media/... so they ALWAYS render reliably in both Chat and WeDoc pages.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Image search query (e.g. "photosynthesis light reactions diagram").' },
        limit: { type: 'number', description: 'Number of images (1-6, default 4).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'generate_image',
    description:
      'Generate a custom AI image (illustration, artwork, photo, hero banner, diagram) using the user configured image-capable model (Gemini / Imagen or OpenAI / OpenRouter), optionally crop & fit it to a WeDoc page aspect ratio and width, and save it to /api/wedoc/media/... so it displays in Chat and on Work Pages.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed visual prompt describing the image to generate.' },
        aspectRatio: {
          type: 'string',
          description: 'Optional aspect ratio preset for clean page fit: 16:9, 4:3, 3:2, 1:1, 2:1, 9:16, 3:4.',
          enum: ['16:9', '4:3', '3:2', '1:1', '2:1', '9:16', '3:4'],
        },
        fitWidth: {
          type: 'string',
          description: 'Optional target page fit width: full (1200px), medium (760px), or compact (480px).',
          enum: ['full', 'medium', 'compact'],
        },
        caption: { type: 'string', description: 'Short caption / filename label for the image.' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'create_svg_visual',
    description:
      'Create a crisp, clean vector diagram, architecture chart, flowchart, timeline, or schematic as an SVG saved locally to /api/wedoc/media/... Works on EVERY model (including local Ollama and Claude) even when raster image generation is unavailable.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short descriptive title for the visual.' },
        svgCode: {
          type: 'string',
          description: 'Complete self-contained <svg viewBox="0 0 800 450" xmlns="http://www.w3.org/2000/svg">...</svg> markup with clean typography, solid background, and high contrast.',
        },
      },
      required: ['title', 'svgCode'],
    },
  },
  {
    name: 'crop_fit_image',
    description:
      'Crop and resize ANY image (/api/wedoc/media/... or https://...) to fit a WeDoc work page cleanly using an aspect ratio preset (16:9, 4:3, 3:2, 1:1, 2:1, 9:16), optional custom percentage crop box, and page width (full/medium/compact).',
    parameters: {
      type: 'object',
      properties: {
        imageUrl: { type: 'string', description: 'Local /api/wedoc/media/... URL or external https:// image URL.' },
        aspectRatio: {
          type: 'string',
          description: 'Target aspect ratio crop: 16:9, 4:3, 3:2, 1:1, 2:1, 9:16, 3:4.',
          enum: ['16:9', '4:3', '3:2', '1:1', '2:1', '9:16', '3:4'],
        },
        fitWidth: {
          type: 'string',
          description: 'Target page width: full (1200px), medium (760px), or compact (480px).',
          enum: ['full', 'medium', 'compact'],
        },
        cropX: { type: 'number', description: 'Optional left crop start in percent (0-95).' },
        cropY: { type: 'number', description: 'Optional top crop start in percent (0-95).' },
        cropWidth: { type: 'number', description: 'Optional crop width in percent (5-100).' },
        cropHeight: { type: 'number', description: 'Optional crop height in percent (5-100).' },
        caption: { type: 'string', description: 'Short label for the cropped image.' },
      },
      required: ['imageUrl'],
    },
  },
  {
    name: 'insert_image_to_page',
    description:
      'Insert a verified/cropped image directly into the user active or specified WeDoc work page with clean page-fit width and alignment so it renders immediately in the document.',
    parameters: {
      type: 'object',
      properties: {
        imageUrl: { type: 'string', description: 'Local /api/wedoc/media/... URL or verified https:// image URL.' },
        pageIdOrSlug: {
          type: 'string',
          description: 'Optional target page slugId, UUID, or title. Omit to insert into the user active open page.',
        },
        alt: { type: 'string', description: 'Alt text / figure title.' },
        width: {
          type: 'number',
          description: 'Rendered width in pixels on the WeDoc page (e.g. 760 for article width, 1000 for wide banner, 480 for compact).',
        },
        align: {
          type: 'string',
          description: 'Horizontal alignment on the page: left, center, or right.',
          enum: ['left', 'center', 'right'],
        },
        caption: { type: 'string', description: 'Optional italic caption shown below the image.' },
      },
      required: ['imageUrl'],
    },
  },
  {
    name: 'extract_page_media',
    description:
      'Extract viewable images (with alt captions and source website URLs) and downloadable files (PDFs, videos, datasets) from any webpage so you can show them directly in Chat or research.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Webpage URL to extract viewable media from.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browse_url',
    description:
      'Open and read a webpage URL in the WeDoc Research Browser (alias for browser_navigate + extract).',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full https:// or http:// URL to open and read.' },
      },
      required: ['url'],
    },
  },
];

function slugifySpaceName(raw: string): string {
  const clean = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 22);
  return clean || `space${Math.random().toString(36).slice(2, 6)}`;
}

function parseXmlToolCalls(text: string): Array<{ tool: string; args: Record<string, any> }> {
  const calls: Array<{ tool: string; args: Record<string, any> }> = [];
  const regex = /<wedoc_tool>\s*([\s\S]*?)\s*<\/wedoc_tool>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const toolName = parsed?.tool || parsed?.name;
      if (typeof toolName === 'string' && toolName.trim()) {
        calls.push({
          tool: toolName.trim(),
          args:
            parsed?.args && typeof parsed.args === 'object'
              ? parsed.args
              : parsed?.arguments && typeof parsed.arguments === 'object'
                ? parsed.arguments
                : {},
        });
      }
    } catch {}
  }
  return calls;
}

function stripXmlToolCalls(text: string): string {
  return String(text || '')
    .replace(/<wedoc_tool>[\s\S]*?<\/wedoc_tool>/gi, '')
    .trim();
}

@Injectable()
export class WedocService {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly pageService: PageService,
    private readonly spaceService: SpaceService,
    private readonly skillsService: WedocSkillsService,
    private readonly webResearchService: WedocWebResearchService,
    private readonly browserBridge: WedocBrowserBridgeService,
    private readonly browserUseService: WedocBrowserUseService,
    private readonly semanticSearchService: WedocSemanticSearchService,
  ) {}

  async semanticSearchWorkspace(
    userId: string,
    workspaceId: string,
    query: string,
    limit = 8,
    ollamaUrl?: string,
  ) {
    const spaces = await this.resolveUserSpaces(userId, workspaceId);
    const spaceMap = new Map(spaces.map((s) => [s.id, s]));
    const spaceIds = spaces.map((s) => s.id);
    if (spaceIds.length === 0) {
      return { ok: true, mode: 'hybrid-local' as const, ollamaModel: null, indexedCount: 0, results: [] };
    }
    const pages = await this.db
      .selectFrom('pages')
      .select(['id', 'slugId', 'title', 'spaceId', 'textContent', 'updatedAt'])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('spaceId', 'in', spaceIds)
      .limit(500)
      .execute();

    const mapped = pages.map((p) => ({
      id: p.id,
      slugId: p.slugId,
      title: p.title || 'Untitled',
      spaceName: spaceMap.get(p.spaceId)?.name || '',
      spaceSlug: spaceMap.get(p.spaceId)?.slug || '',
      textContent: String(p.textContent || ''),
      updatedAt: p.updatedAt ? String(p.updatedAt) : undefined,
    }));

    const res = await this.semanticSearchService.search(
      workspaceId,
      query,
      mapped,
      limit,
      ollamaUrl,
    );
    return { ok: true, ...res };
  }

  async reindexWorkspaceSemantic(
    userId: string,
    workspaceId: string,
    ollamaUrl?: string,
  ) {
    const spaces = await this.resolveUserSpaces(userId, workspaceId);
    const spaceMap = new Map(spaces.map((s) => [s.id, s]));
    const spaceIds = spaces.map((s) => s.id);
    if (spaceIds.length === 0) {
      return { ok: true, indexedCount: 0, updatedCount: 0, ollamaModel: null, mode: 'hybrid-local' as const };
    }
    const pages = await this.db
      .selectFrom('pages')
      .select(['id', 'slugId', 'title', 'spaceId', 'textContent', 'updatedAt'])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('spaceId', 'in', spaceIds)
      .limit(500)
      .execute();

    const mapped = pages.map((p) => ({
      id: p.id,
      slugId: p.slugId,
      title: p.title || 'Untitled',
      spaceName: spaceMap.get(p.spaceId)?.name || '',
      spaceSlug: spaceMap.get(p.spaceId)?.slug || '',
      textContent: String(p.textContent || ''),
      updatedAt: p.updatedAt ? String(p.updatedAt) : undefined,
    }));

    const res = await this.semanticSearchService.syncAndIndexWorkspace(
      workspaceId,
      mapped,
      ollamaUrl,
      60,
    );
    return { ok: true, ...res };
  }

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
    const backlinksByPageId: Record<
      string,
      Array<{ id: string; title: string; slugId: string; spaceSlug: string }>
    > = {};
    const unlinkedMentionsByPageId: Record<
      string,
      Array<{ id: string; title: string; slugId: string; spaceSlug: string; snippet: string }>
    > = {};

    for (const p of pages) {
      degree.set(p.id, 0);
      backlinksByPageId[p.id] = [];
      unlinkedMentionsByPageId[p.id] = [];
    }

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
        error:
          'Ollama not reachable on localhost:11434. Start Ollama or choose Gemini, Claude, or OpenAI.',
      };
    }
  }

  private async resolveUserSpaces(userId: string, workspaceId: string) {
    const userSpaceIds = this.spaceMemberRepo.getUserSpaceIdsQuery(userId);
    return this.db
      .selectFrom('spaces')
      .selectAll()
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('id', 'in', userSpaceIds)
      .orderBy('createdAt', 'asc')
      .execute();
  }

  private async findSpace(userId: string, workspaceId: string, identifier?: string) {
    const spaces = await this.resolveUserSpaces(userId, workspaceId);
    if (!identifier) return spaces[0] || null;
    const needle = String(identifier).trim().toLowerCase();
    return (
      spaces.find((s) => s.id.toLowerCase() === needle) ||
      spaces.find((s) => s.slug.toLowerCase() === needle) ||
      spaces.find((s) => s.name.toLowerCase() === needle) ||
      spaces.find((s) => s.name.toLowerCase().includes(needle)) ||
      null
    );
  }

  private async findPage(userId: string, workspaceId: string, identifier: string) {
    const spaces = await this.resolveUserSpaces(userId, workspaceId);
    const spaceIds = spaces.map((s) => s.id);
    if (spaceIds.length === 0) return null;

    const needle = String(identifier || '').trim();
    if (!needle) return null;

    const pages = await this.db
      .selectFrom('pages')
      .selectAll()
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('spaceId', 'in', spaceIds)
      .limit(300)
      .execute();

    const lower = needle.toLowerCase();
    return (
      pages.find((p) => p.id.toLowerCase() === lower) ||
      pages.find((p) => p.slugId.toLowerCase() === lower) ||
      pages.find((p) => String(p.title || '').toLowerCase() === lower) ||
      pages.find((p) => String(p.title || '').toLowerCase().includes(lower)) ||
      null
    );
  }

  async getBriefResearchContext(
    userId: string,
    workspaceId: string,
    activePageSlug?: string,
  ): Promise<string> {
    const spaces = await this.resolveUserSpaces(userId, workspaceId);
    const spaceById = new Map(spaces.map((s) => [s.id, s]));
    const parts: string[] = [];
    if (spaces.length > 0) {
      parts.push(`Spaces: ${spaces.map((s) => s.name).join(', ')}`);
    }
    if (activePageSlug) {
      const page = await this.findPage(userId, workspaceId, activePageSlug);
      if (page) {
        const sp = spaceById.get(page.spaceId);
        parts.push(
          `Active Page: "${page.title || 'Untitled'}" (Space: ${sp?.name || 'Workspace'})\nExcerpt: ${String(page.textContent || '').slice(0, 900)}`,
        );
      }
    } else if (spaces.length > 0) {
      const recent = await this.db
        .selectFrom('pages')
        .select(['title', 'spaceId', 'textContent'])
        .where('workspaceId', '=', workspaceId)
        .where('deletedAt', 'is', null)
        .where(
          'spaceId',
          'in',
          spaces.map((s) => s.id),
        )
        .orderBy('updatedAt', 'desc')
        .limit(4)
        .execute();
      if (recent.length > 0) {
        parts.push(
          'Recent Pages:\n' +
            recent
              .map(
                (p) =>
                  `- "${p.title || 'Untitled'}" (${spaceById.get(p.spaceId)?.name || ''}): ${String(p.textContent || '').slice(0, 180)}`,
              )
              .join('\n'),
        );
      }
    }
    return parts.join('\n');
  }

  async saveWebPageToWedoc(
    user: User,
    workspaceId: string,
    params: { url: string; title?: string; content?: string; spaceSlug?: string },
  ) {
    const hasLiveContent = Boolean(params.content && params.content.trim().length > 40);
    const browsed = hasLiveContent ? null : await this.webResearchService.browseUrl(params.url);
    const space = await this.findSpace(user.id, workspaceId, params.spaceSlug);
    if (!space) {
      throw new Error('No accessible Space found in your workspace.');
    }
    const finalUrl = browsed?.finalUrl || params.url;
    const pageTitle = String(params.title || browsed?.title || params.url).trim().slice(0, 140);
    const bodyText = hasLiveContent
      ? String(params.content).trim()
      : browsed?.content || 'Could not extract readable text from this page.';
    const rawMd = [
      `> Source: [${finalUrl}](${finalUrl})`,
      `> Captured: ${new Date().toLocaleString()}`,
      '',
      browsed?.description ? `**Summary:** ${browsed.description}\n` : '',
      bodyText,
    ]
      .filter(Boolean)
      .join('\n');
    const md = await this.webResearchService.materializeMarkdownImages(rawMd);

    const created = await this.pageService.create(user.id, workspaceId, {
      title: pageTitle,
      spaceId: space.id,
      content: md,
      format: 'markdown',
    } as any);

    return {
      ok: true,
      page: {
        id: created.id,
        slugId: created.slugId,
        title: created.title,
        spaceSlug: space.slug,
        spaceName: space.name,
        navigateTo: `/s/${space.slug}/p/${created.slugId}`,
      },
    };
  }

  /**
   * Localize (if external) and insert a cleanly fitted image directly into a WeDoc work page.
   * Appends cleanly so existing user content is never lost.
   */
  async insertImageIntoPage(
    user: User,
    workspaceId: string,
    params: {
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
    let finalSrc = String(params.imageUrl || '').trim();
    if (!finalSrc) {
      return { ok: false, error: 'Image URL is required.' };
    }

    // Ensure external URLs or image-proxy URLs are localized into /api/wedoc/media/... before placing on page
    if (finalSrc.startsWith('/api/wedoc/image-proxy?')) {
      try {
        const u = new URL(finalSrc, 'http://localhost');
        const inner = u.searchParams.get('url');
        if (inner) finalSrc = inner;
      } catch {}
    }
    if (/^https?:\/\//i.test(finalSrc)) {
      const fetched = await this.webResearchService.fetchProxiedImage(finalSrc);
      if (fetched.ok && fetched.buffer && fetched.contentType) {
        const saved = this.webResearchService.saveBufferAsMedia(
          fetched.buffer,
          fetched.contentType,
          params.alt || params.caption || 'page-figure',
          '',
          finalSrc,
        );
        if (saved.ok && saved.viewUrl) {
          finalSrc = saved.viewUrl;
        }
      }
    }

    const safeAlt = String(params.alt || params.caption || 'Figure')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const safeAlign =
      params.align === 'left' || params.align === 'right' ? params.align : 'center';
    const numericWidth =
      typeof params.width === 'number'
        ? Math.max(180, Math.min(1400, Math.round(params.width)))
        : typeof params.width === 'string' && /^\d+$/.test(params.width.trim())
          ? Math.max(180, Math.min(1400, Number(params.width.trim())))
          : 720;

    const imgHtml = `<img src="${finalSrc}" alt="${safeAlt}" width="${numericWidth}" data-align="${safeAlign}" />`;
    const captionLine = params.caption
      ? `\n\n*${String(params.caption).trim()}*`
      : '';
    const blockMd = `${imgHtml}${captionLine}`;

    let targetPage = params.pageSlugOrId
      ? await this.findPage(user.id, workspaceId, params.pageSlugOrId)
      : null;

    if (!targetPage) {
      // Create a fresh page in the requested or first accessible Space if no active page exists
      const space = await this.findSpace(user.id, workspaceId, params.spaceSlug);
      if (!space) {
        return { ok: false, error: 'No accessible Space found in your workspace.' };
      }
      const created = await this.pageService.create(user.id, workspaceId, {
        title: String(params.pageTitle || params.alt || params.caption || 'Visual Notes').slice(0, 120),
        spaceId: space.id,
        content: blockMd,
        format: 'markdown',
      } as any);
      return {
        ok: true,
        viewUrl: finalSrc,
        page: {
          id: created.id,
          slugId: created.slugId,
          title: created.title,
          spaceSlug: space.slug,
          spaceName: space.name,
          navigateTo: `/s/${space.slug}/p/${created.slugId}`,
        },
      };
    }

    const space = await this.findSpace(user.id, workspaceId, targetPage.spaceId);
    const hasExistingText = String(targetPage.textContent || '').trim().length > 0;
    const appendContent = hasExistingText ? `\n\n${blockMd}` : blockMd;

    await this.pageService.update(
      targetPage,
      {
        pageId: targetPage.id,
        content: appendContent,
        operation: 'append',
        format: 'markdown',
      } as any,
      user,
    );

    return {
      ok: true,
      viewUrl: finalSrc,
      page: {
        id: targetPage.id,
        slugId: targetPage.slugId,
        title: targetPage.title || 'Untitled',
        spaceSlug: space?.slug || '',
        spaceName: space?.name || '',
        navigateTo: space ? `/s/${space.slug}/p/${targetPage.slugId}` : undefined,
      },
    };
  }

  private async executeAgentTool(
    user: User,
    workspaceId: string,
    toolName: string,
    args: Record<string, any>,
    options: {
      allowBrowser: boolean;
      liveBrowserAvailable: boolean;
      sessionId: string;
      config: WedocAiConfigDto;
      skillsContext: string;
      history?: Array<{ role: string; content: string }>;
      workMemory?: string;
      workspaceContext?: string;
      activePageSlug?: string;
      onEvent?: (ev: WedocAgentStreamEvent) => void;
      visitedUrls: Array<{ url: string; title: string; excerpt?: string }>;
    },
  ): Promise<{
    ok: boolean;
    summary: string;
    result: any;
    navigateTo?: string;
    mutated?: 'space' | 'page' | 'workspace';
    clientAction?: WedocAgentActionRecord['clientAction'];
  }> {
    try {
      if (toolName === 'get_workspace_info') {
        const ws = await this.db
          .selectFrom('workspaces')
          .select(['id', 'name', 'description'])
          .where('id', '=', workspaceId)
          .executeTakeFirst();
        const spaces = await this.resolveUserSpaces(user.id, workspaceId);
        const spaceIds = spaces.map((s) => s.id);
        const pageCount =
          spaceIds.length > 0
            ? await this.db
                .selectFrom('pages')
                .select((eb) => eb.fn.countAll<number>().as('count'))
                .where('workspaceId', '=', workspaceId)
                .where('deletedAt', 'is', null)
                .where('spaceId', 'in', spaceIds)
                .executeTakeFirst()
            : { count: 0 };
        return {
          ok: true,
          summary: `Workspace "${ws?.name || 'WeDoc'}" (${spaces.length} spaces, ${Number(pageCount?.count || 0)} pages)`,
          result: {
            workspace: ws,
            spaceCount: spaces.length,
            pageCount: Number(pageCount?.count || 0),
            spaces: spaces.map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
          },
        };
      }

      if (toolName === 'list_spaces') {
        const spaces = await this.resolveUserSpaces(user.id, workspaceId);
        return {
          ok: true,
          summary: `Found ${spaces.length} space${spaces.length === 1 ? '' : 's'}`,
          result: spaces.map((s) => ({
            id: s.id,
            name: s.name,
            slug: s.slug,
            description: s.description || '',
          })),
        };
      }

      if (toolName === 'create_space') {
        const name = String(args?.name || '').trim();
        if (!name) return { ok: false, summary: 'Space name is required', result: { error: 'Missing name' } };
        const baseSlug = slugifySpaceName(args?.slug || name);
        const existing = await this.resolveUserSpaces(user.id, workspaceId);
        let slug = baseSlug;
        let suffix = 2;
        while (existing.some((s) => s.slug.toLowerCase() === slug.toLowerCase())) {
          slug = `${baseSlug.slice(0, 18)}${suffix++}`;
        }
        const created = await this.spaceService.createSpace(user, workspaceId, {
          name,
          slug,
          description: args?.description ? String(args.description) : undefined,
        } as any);
        return {
          ok: true,
          summary: `Created space "${created.name}"`,
          mutated: 'space',
          navigateTo: `/s/${created.slug}`,
          result: {
            id: created.id,
            name: created.name,
            slug: created.slug,
            description: created.description || '',
          },
        };
      }

      if (toolName === 'update_space') {
        const space = await this.findSpace(user.id, workspaceId, args?.spaceIdOrSlug);
        if (!space) {
          return { ok: false, summary: `Space "${args?.spaceIdOrSlug}" not found`, result: { error: 'Space not found' } };
        }
        const updated = await this.spaceService.updateSpace(
          {
            spaceId: space.id,
            name: args?.name ? String(args.name) : space.name,
            description: args?.description !== undefined ? String(args.description) : space.description,
            slug: space.slug,
          } as any,
          workspaceId,
        );
        return {
          ok: true,
          summary: `Updated space "${updated.name}"`,
          mutated: 'space',
          navigateTo: `/s/${updated.slug}`,
          result: { id: updated.id, name: updated.name, slug: updated.slug },
        };
      }

      if (toolName === 'delete_space') {
        if (args?.confirmDelete !== true) {
          return {
            ok: false,
            summary: 'Blocked space deletion — requires explicit user permission',
            result: {
              error:
                'Non-destructive guard: Never delete a Space without explicit user permission. Ask the user to confirm first.',
            },
          };
        }
        const space = await this.findSpace(user.id, workspaceId, args?.spaceIdOrSlug);
        if (!space) {
          return { ok: false, summary: `Space "${args?.spaceIdOrSlug}" not found`, result: { error: 'Space not found' } };
        }
        await this.spaceService.trashSpace(space, user);
        return {
          ok: true,
          summary: `Moved space "${space.name}" to Trash`,
          mutated: 'space',
          result: { deleted: true, id: space.id, name: space.name },
        };
      }

      if (toolName === 'list_pages') {
        const spaces = await this.resolveUserSpaces(user.id, workspaceId);
        const spaceMap = new Map(spaces.map((s) => [s.id, s]));
        let targetIds = spaces.map((s) => s.id);
        if (args?.spaceSlug) {
          const sp = await this.findSpace(user.id, workspaceId, args.spaceSlug);
          if (sp) targetIds = [sp.id];
        }
        const limit = Math.max(1, Math.min(100, Number(args?.limit) || 40));
        const pages =
          targetIds.length > 0
            ? await this.db
                .selectFrom('pages')
                .select(['id', 'slugId', 'title', 'spaceId', 'parentPageId', 'updatedAt'])
                .where('workspaceId', '=', workspaceId)
                .where('deletedAt', 'is', null)
                .where('spaceId', 'in', targetIds)
                .orderBy('updatedAt', 'desc')
                .limit(limit)
                .execute()
            : [];
        return {
          ok: true,
          summary: `Listed ${pages.length} page${pages.length === 1 ? '' : 's'}`,
          result: pages.map((p) => ({
            id: p.id,
            slugId: p.slugId,
            title: p.title || 'Untitled',
            spaceSlug: spaceMap.get(p.spaceId)?.slug || '',
            spaceName: spaceMap.get(p.spaceId)?.name || '',
            parentPageId: p.parentPageId,
          })),
        };
      }

      if (toolName === 'search_pages') {
        const query = String(args?.query || '').trim();
        const sem = await this.semanticSearchWorkspace(
          user.id,
          workspaceId,
          query,
          12,
          options?.config?.ollamaUrl,
        );
        const hits = sem.results.map((r) => ({
          id: r.id,
          slugId: r.slugId,
          title: r.title,
          spaceSlug: r.spaceSlug,
          score: r.score,
          mode: r.mode,
          excerpt: r.excerpt.slice(0, 260),
        }));
        return {
          ok: true,
          summary: `Found ${hits.length} matching page${hits.length === 1 ? '' : 's'} for "${args?.query}"`,
          result: hits,
        };
      }

      if (toolName === 'read_page') {
        const page = await this.findPage(user.id, workspaceId, args?.pageIdOrSlug);
        if (!page) {
          return {
            ok: false,
            summary: `Page "${args?.pageIdOrSlug}" not found`,
            result: { error: 'Page not found' },
          };
        }
        const space = await this.findSpace(user.id, workspaceId, page.spaceId);
        return {
          ok: true,
          summary: `Read page "${page.title || 'Untitled'}"`,
          result: {
            id: page.id,
            slugId: page.slugId,
            title: page.title || 'Untitled',
            spaceSlug: space?.slug || '',
            spaceName: space?.name || '',
            textContent: String(page.textContent || '').slice(0, 8000),
          },
        };
      }

      if (toolName === 'create_page') {
        const title = String(args?.title || '').trim();
        if (!title) return { ok: false, summary: 'Page title is required', result: { error: 'Missing title' } };
        let space = await this.findSpace(user.id, workspaceId, args?.spaceSlug);
        if (!space && args?.spaceSlug) {
          // Auto-create requested space if it does not exist yet
          const slug = slugifySpaceName(args.spaceSlug);
          space = await this.spaceService.createSpace(user, workspaceId, {
            name: String(args.spaceSlug),
            slug,
          } as any);
        }
        if (!space) {
          return { ok: false, summary: 'No Space available to create page', result: { error: 'No space found' } };
        }
        let parentPageId: string | undefined;
        if (args?.parentPageId) {
          const parent = await this.findPage(user.id, workspaceId, args.parentPageId);
          if (parent && parent.spaceId === space.id) {
            parentPageId = parent.id;
          }
        }
        const rawContentMd = args?.contentMarkdown ? String(args.contentMarkdown) : undefined;
        const contentMd = rawContentMd
          ? await this.webResearchService.materializeMarkdownImages(rawContentMd)
          : undefined;
        const created = await this.pageService.create(user.id, workspaceId, {
          title,
          spaceId: space.id,
          parentPageId,
          content: contentMd,
          format: contentMd ? 'markdown' : undefined,
        } as any);
        return {
          ok: true,
          summary: `Created page "${created.title}" in ${space.name}`,
          mutated: 'page',
          navigateTo: `/s/${space.slug}/p/${created.slugId}`,
          result: {
            id: created.id,
            slugId: created.slugId,
            title: created.title,
            spaceSlug: space.slug,
            spaceName: space.name,
            url: `/s/${space.slug}/p/${created.slugId}`,
          },
        };
      }

      if (toolName === 'update_page') {
        const page = await this.findPage(user.id, workspaceId, args?.pageIdOrSlug);
        if (!page) {
          return {
            ok: false,
            summary: `Page "${args?.pageIdOrSlug}" not found`,
            result: { error: 'Page not found' },
          };
        }
        const space = await this.findSpace(user.id, workspaceId, page.spaceId);
        // Non-destructive protection: default to 'append' and refuse silent 'replace' on non-empty pages!
        const opRaw = String(args?.operation || 'append').toLowerCase();
        const hasExistingText = String(page.textContent || '').trim().length > 0;
        let operation: 'append' | 'prepend' | 'replace' =
          opRaw === 'prepend' ? 'prepend' : opRaw === 'replace' ? 'replace' : 'append';
        let protectedExisting = false;
        if (operation === 'replace' && hasExistingText && args?.confirmOverwrite !== true) {
          operation = 'append';
          protectedExisting = true;
        }

        let contentMd =
          args?.contentMarkdown !== undefined
            ? await this.webResearchService.materializeMarkdownImages(String(args.contentMarkdown))
            : undefined;
        if (contentMd !== undefined && operation === 'append' && hasExistingText) {
          contentMd = `\n\n---\n\n${contentMd}`;
        }

        const updated = await this.pageService.update(
          page,
          {
            pageId: page.id,
            title: args?.title ? String(args.title) : undefined,
            content: contentMd,
            operation: contentMd !== undefined ? operation : undefined,
            format: contentMd !== undefined ? 'markdown' : undefined,
          } as any,
          user,
        );
        return {
          ok: true,
          summary: protectedExisting
            ? `Appended to "${updated?.title || page.title}" (preserved existing content)`
            : `Updated "${updated?.title || page.title}" (${operation})`,
          mutated: 'page',
          navigateTo: space ? `/s/${space.slug}/p/${page.slugId}` : undefined,
          result: {
            id: page.id,
            slugId: page.slugId,
            title: updated?.title || page.title,
            operation,
            preservedExistingContent: protectedExisting || operation !== 'replace',
            spaceSlug: space?.slug || '',
          },
        };
      }

      if (toolName === 'move_page') {
        const page = await this.findPage(user.id, workspaceId, args?.pageIdOrSlug);
        if (!page) {
          return { ok: false, summary: `Page "${args?.pageIdOrSlug}" not found`, result: { error: 'Page not found' } };
        }
        const targetSpace = await this.findSpace(user.id, workspaceId, args?.targetSpaceSlug);
        if (!targetSpace) {
          return { ok: false, summary: `Space "${args?.targetSpaceSlug}" not found`, result: { error: 'Space not found' } };
        }
        await this.pageService.movePageToSpace(page, targetSpace.id, user.id);
        return {
          ok: true,
          summary: `Moved "${page.title}" to ${targetSpace.name}`,
          mutated: 'page',
          navigateTo: `/s/${targetSpace.slug}/p/${page.slugId}`,
          result: { moved: true, pageId: page.id, spaceSlug: targetSpace.slug },
        };
      }

      if (toolName === 'delete_page') {
        if (args?.confirmDelete !== true) {
          return {
            ok: false,
            summary: 'Blocked page deletion — requires explicit user permission',
            result: {
              error:
                'Non-destructive guard: Never delete a page without explicit user permission. Ask the user to confirm first.',
            },
          };
        }
        const page = await this.findPage(user.id, workspaceId, args?.pageIdOrSlug);
        if (!page) {
          return { ok: false, summary: `Page "${args?.pageIdOrSlug}" not found`, result: { error: 'Page not found' } };
        }
        await this.pageService.removePage(page.id, user.id, workspaceId);
        return {
          ok: true,
          summary: `Moved page "${page.title}" to Trash`,
          mutated: 'page',
          result: { deleted: true, id: page.id, title: page.title },
        };
      }

      if (toolName === 'create_workspace') {
        const name = String(args?.name || '').trim();
        if (!name) {
          return { ok: false, summary: 'Workspace name is required', result: { error: 'Missing name' } };
        }
        const parentDir = args?.parentDir ? String(args.parentDir).trim() : undefined;
        const switchImmediately = args?.switchImmediately !== false;
        return {
          ok: true,
          summary: `Creating local workspace "${name}"`,
          mutated: 'workspace',
          clientAction: {
            type: 'create_workspace',
            name,
            parentDir,
            switchImmediately,
          },
          result: {
            scheduled: true,
            name,
            parentDir: parentDir || 'default WeDoc Workspaces folder',
            switchImmediately,
          },
        };
      }

      if (toolName === 'deep_web_research') {
        if (!options.allowBrowser) {
          return {
            ok: false,
            summary: 'Browser access is turned off',
            result: {
              error: 'Live Browser access is disabled. Ask the user to turn Browser: On in the AI panel.',
            },
          };
        }
        const researchTask = String(args?.task || '').trim();
        if (!researchTask) {
          return { ok: false, summary: 'Research task is required', result: { error: 'Missing task' } };
        }
        options.onEvent?.({
          type: 'browser',
          payload: {
            action: 'reading',
            url: args?.startUrl || undefined,
            title: `Deep Research: ${researchTask.slice(0, 60)}`,
          },
        });
        const runRes = await this.browserUseService.runDeepResearch(
          {
            task: researchTask,
            startUrl: args?.startUrl ? String(args.startUrl) : undefined,
            maxSteps: Number(args?.maxSteps) || 12,
            config: options.config,
            skillsContext: options.skillsContext,
            history: options.history,
            workMemory: options.workMemory,
            visitedUrls: options.visitedUrls,
            workspaceContext: options.workspaceContext,
          },
          (ev) => {
            if (ev.event === 'frame') {
              options.onEvent?.({ type: 'browser_frame', payload: ev });
            } else if (ev.event === 'log' || ev.event === 'status') {
              options.onEvent?.({
                type: 'browser_log',
                payload: { message: ev.message || '' },
              });
            }
          },
        );
        for (const v of runRes.visitedUrls || []) {
          if (v.url && !options.visitedUrls.some((x) => x.url === v.url)) {
            options.visitedUrls.push({ url: v.url, title: v.title || v.url });
          }
        }
        return {
          ok: runRes.ok,
          summary: runRes.ok
            ? `Deep research completed (${runRes.steps || 1} steps, ${(runRes.visitedUrls || []).length} sources)`
            : runRes.error || 'Deep research failed',
          result: runRes.ok
            ? {
                finalResult: String(runRes.finalResult || '').slice(0, 10000),
                steps: runRes.steps,
                durationSeconds: runRes.durationSeconds,
                visitedUrls: runRes.visitedUrls || [],
              }
            : { error: runRes.error, visitedUrls: runRes.visitedUrls || [] },
        };
      }

      if (toolName === 'web_search') {
        if (!options.allowBrowser) {
          return {
            ok: false,
            summary: 'Browser access is turned off',
            result: {
              error: 'Live Browser access is disabled. Ask the user to enable Browser Access in the AI panel.',
            },
          };
        }
        const query = String(args?.query || '').trim();
        options.onEvent?.({
          type: 'browser',
          payload: {
            action: 'search',
            query,
            url: `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
            title: `Searching: ${query}`,
          },
        });
        const res = await this.webResearchService.webSearch(query, args?.maxResults || 5);
        return {
          ok: res.ok,
          summary: res.ok
            ? `Searched web for "${query}" (${res.results.length} results)`
            : res.error || 'Web search failed',
          result: res,
        };
      }

      // Helper for browser-use live Chromium commands
      const runLiveBrowser = async (
        action: BrowserUseAction,
        cmdArgs: Record<string, any>,
        activityLabel: string,
      ) => {
        if (!options.allowBrowser) {
          return {
            ok: false,
            summary: 'Browser access is turned off',
            result: {
              error:
                'Live Browser access is disabled. Ask the user to enable Browser: On in the AI panel.',
            },
          };
        }

        const canUseLive =
          (options.liveBrowserAvailable && Boolean(options.onEvent)) ||
          this.browserBridge.hasLiveClient();

        if (!canUseLive) {
          // Graceful headless fallback for navigate / browse_url
          if ((action === 'navigate' || action === 'extract') && cmdArgs.url) {
            const page = await this.webResearchService.browseUrl(String(cmdArgs.url));
            if (page.ok) {
              options.visitedUrls.push({
                url: page.finalUrl || page.url,
                title: page.title || page.url,
                excerpt: page.excerpt,
              });
            }
            return {
              ok: page.ok,
              summary: page.ok
                ? `Read "${page.title || page.url}"`
                : page.error || `Failed to load ${cmdArgs.url}`,
              result: page.ok
                ? {
                    url: page.finalUrl,
                    title: page.title,
                    content: page.content.slice(0, 6500),
                    links: page.links.slice(0, 12),
                  }
                : { error: page.error },
            };
          }
          return {
            ok: false,
            summary: `Live desktop browser unavailable for ${action}`,
            result: {
              error:
                'Interactive clicking/typing requires the WeDoc Desktop live browser panel. Use web_search or browse_url instead.',
            },
          };
        }

        options.onEvent?.({
          type: 'browser',
          payload: {
            action: action === 'navigate' ? 'navigate' : 'reading',
            url: cmdArgs.url,
            title: activityLabel,
          },
        });

        const res = await this.browserBridge.dispatchCommand({
          sessionId: options.sessionId,
          action,
          args: cmdArgs,
          emitDirect: options.onEvent
            ? (cmd) => options.onEvent?.({ type: 'browser_command', payload: cmd })
            : undefined,
        });

        if (!res.ok) {
          return {
            ok: false,
            summary: res.error || `Browser ${action} failed`,
            result: { error: res.error || `Browser ${action} failed` },
          };
        }

        const snap = res.data || {};
        if (snap.url && !options.visitedUrls.some((v) => v.url === snap.url)) {
          options.visitedUrls.push({
            url: snap.url,
            title: snap.title || snap.url,
            excerpt: String(snap.visibleText || snap.excerpt || '').slice(0, 260),
          });
        }

        // Format compact browser-use element index list for LLM reasoning
        const formattedElements = Array.isArray(snap.elements)
          ? snap.elements.slice(0, 55).map((el: any) => {
              const parts = [`[${el.index}] <${el.tag}`];
              if (el.type) parts.push(`type=${el.type}`);
              if (el.role) parts.push(`role=${el.role}`);
              if (el.placeholder) parts.push(`placeholder="${el.placeholder}"`);
              if (el.value) parts.push(`value="${el.value}"`);
              parts.push('>');
              if (el.text) parts.push(` "${el.text}"`);
              if (el.href) parts.push(` (${el.href})`);
              return parts.join('');
            })
          : undefined;

        const payloadForLlm: Record<string, any> = {
          url: snap.url,
          title: snap.title,
          scrollPercent: snap.scrollPercent,
          actionDetails: snap.actionDetails,
          elements: formattedElements,
          visibleText: snap.visibleText ? String(snap.visibleText).slice(0, 4800) : undefined,
          content: snap.content ? String(snap.content).slice(0, 9000) : undefined,
          links: Array.isArray(snap.links) ? snap.links.slice(0, 15) : undefined,
        };

        if (snap.hasChallengeNotice) {
          payloadForLlm.humanVerificationRequired =
            'This website displayed a human verification / CAPTCHA check. Do NOT attempt to bypass it. Pause and tell the user to complete it directly inside the WeDoc Live Browser panel, then continue.';
        }

        return {
          ok: true,
          summary: snap.summary || activityLabel,
          result: payloadForLlm,
        };
      };

      if (toolName === 'take_web_screenshot') {
        if (!options.allowBrowser) {
          return { ok: false, summary: 'Browser access is off', result: { error: 'Enable Browser: On first.' } };
        }
        const rawUrl = String(args?.url || '').trim();
        const url = rawUrl
          ? /^https?:\/\//i.test(rawUrl)
            ? rawUrl
            : `https://${rawUrl}`
          : '';
        options.onEvent?.({
          type: 'status',
          payload: { stage: 'capturing', message: url ? `Taking screenshot of ${url}...` : 'Taking screenshot of active browser tab...' },
        });

        let imageDataUrl: string | undefined;
        let finalUrl = url;
        let hasChallengeNotice = false;

        // 1. Prefer live visible Electron Edge Browser capture so user-opened & signed-in pages render cleanly
        if (options.liveBrowserAvailable || this.browserBridge.hasLiveClient()) {
          const liveShot = await this.browserBridge.dispatchCommand({
            sessionId: options.sessionId || 'chat',
            action: 'screenshot',
            args: { url: url || undefined },
            emitDirect: options.onEvent
              ? (cmd) => options.onEvent?.({ type: 'browser_command', payload: cmd })
              : undefined,
            timeoutMs: 18000,
          });
          if (liveShot.ok && liveShot.data?.imageDataUrl) {
            imageDataUrl = liveShot.data.imageDataUrl;
            finalUrl = liveShot.data.url || finalUrl;
            hasChallengeNotice = Boolean(liveShot.data.hasChallengeNotice);
          }
        }

        // 2. Fallback to headless screenshot if live browser was not available
        if (!imageDataUrl && finalUrl) {
          const shot = await this.browserUseService.captureHeadlessScreenshot(finalUrl);
          if (!shot.ok || !shot.image) {
            return { ok: false, summary: shot.error || 'Screenshot failed', result: { error: shot.error } };
          }
          imageDataUrl = shot.image;
        }

        if (!imageDataUrl) {
          return {
            ok: false,
            summary: 'No webpage open to screenshot',
            result: { error: 'Provide a webpage URL or open a page in the Edge Browser first.' },
          };
        }

        const saved = this.webResearchService.saveScreenshotDataUrl(
          imageDataUrl,
          String(args?.caption || 'web-screenshot'),
          finalUrl,
        );
        if (!saved.ok) {
          return { ok: false, summary: saved.error || 'Could not save screenshot', result: { error: saved.error } };
        }
        options.onEvent?.({
          type: 'browser_frame',
          payload: { url: finalUrl, title: args?.caption || finalUrl, image: imageDataUrl },
        });
        return {
          ok: true,
          summary: `Captured screenshot "${saved.fileName}"`,
          result: {
            ...saved,
            hasChallengeNotice,
            note: hasChallengeNotice
              ? 'This webpage currently shows a sign-in or human verification check. Ask the user to complete it directly in the Edge Browser panel before capturing again.'
              : undefined,
            markdownImage: `![${args?.caption || finalUrl}](${saved.viewUrl})\n*Source: [${finalUrl}](${finalUrl})*`,
          },
        };
      }

      if (toolName === 'download_web_file') {
        if (!options.allowBrowser) {
          return { ok: false, summary: 'Browser access is off', result: { error: 'Enable Browser: On first.' } };
        }
        const rawUrl = String(args?.url || '').trim();
        options.onEvent?.({ type: 'status', payload: { stage: 'downloading', message: `Downloading file to workspace...` } });
        const saved = await this.webResearchService.downloadFileToWorkspace(rawUrl, args?.fileName);
        return {
          ok: saved.ok,
          summary: saved.ok
            ? `Downloaded "${saved.fileName}" to workspace Downloads`
            : saved.error || 'Download failed',
          result: saved,
        };
      }

      if (toolName === 'find_web_images') {
        if (!options.allowBrowser) {
          return { ok: false, summary: 'Browser access is off', result: { error: 'Enable Browser: On first.' } };
        }
        const q = String(args?.query || '').trim();
        options.onEvent?.({ type: 'status', payload: { stage: 'searching', message: `Finding & verifying images for "${q}"...` } });
        const found = await this.webResearchService.findImages(q, Number(args?.limit) || 4, true);
        return {
          ok: found.ok,
          summary: found.ok
            ? `Found & verified ${found.images.length} viewable image${found.images.length === 1 ? '' : 's'}`
            : `No verified images found for "${q}"`,
          result: {
            ...found,
            images: found.images.map((im) => ({
              ...im,
              markdownImage: `![${im.alt}](${im.viewUrl})`,
            })),
          },
        };
      }

      if (toolName === 'generate_image') {
        const imgPrompt = String(args?.prompt || '').trim();
        if (!imgPrompt) {
          return { ok: false, summary: 'Image prompt is required', result: { error: 'Missing prompt' } };
        }
        options.onEvent?.({
          type: 'status',
          payload: { stage: 'generating_image', message: `Generating image...` },
        });
        const generated = await this.webResearchService.generateAiImage({
          prompt: imgPrompt,
          config: options.config,
          aspectRatio: args?.aspectRatio ? String(args.aspectRatio) : undefined,
          fitWidth: args?.fitWidth as any,
          caption: args?.caption ? String(args.caption) : imgPrompt.slice(0, 48),
        });
        if (!generated.ok || !generated.viewUrl) {
          return {
            ok: false,
            summary: generated.modelSupportsImageGeneration === false
              ? 'Active model does not support raster image generation'
              : generated.error || 'Image generation failed',
            result: generated,
          };
        }
        const label = String(args?.caption || imgPrompt.slice(0, 64));
        return {
          ok: true,
          summary: `Generated image "${generated.fileName}"${generated.width ? ` (${generated.width}x${generated.height})` : ''}`,
          result: {
            ...generated,
            markdownImage: `![${label}](${generated.viewUrl})`,
            htmlImage: `<img src="${generated.viewUrl}" alt="${label.replace(/"/g, '&quot;')}" width="${Math.min(760, generated.width || 720)}" data-align="center" />`,
          },
        };
      }

      if (toolName === 'create_svg_visual') {
        const title = String(args?.title || 'Diagram').trim();
        const svgCode = String(args?.svgCode || '').trim();
        options.onEvent?.({
          type: 'status',
          payload: { stage: 'generating_image', message: `Creating visual "${title}"...` },
        });
        const saved = this.webResearchService.saveSvgVisual({ title, svgCode });
        if (!saved.ok || !saved.viewUrl) {
          return {
            ok: false,
            summary: saved.error || 'Could not save SVG visual',
            result: saved,
          };
        }
        return {
          ok: true,
          summary: `Created visual diagram "${title}"`,
          result: {
            ...saved,
            markdownImage: `![${title}](${saved.viewUrl})`,
          },
        };
      }

      if (toolName === 'crop_fit_image') {
        const src = String(args?.imageUrl || '').trim();
        if (!src) {
          return { ok: false, summary: 'imageUrl is required', result: { error: 'Missing imageUrl' } };
        }
        options.onEvent?.({
          type: 'status',
          payload: { stage: 'cropping', message: `Cropping & fitting image to page...` },
        });
        const cropped = await this.webResearchService.cropAndFitImage({
          src,
          aspectRatio: args?.aspectRatio ? String(args.aspectRatio) : undefined,
          fitWidth: args?.fitWidth as any,
          crop:
            args?.cropX !== undefined ||
            args?.cropY !== undefined ||
            args?.cropWidth !== undefined ||
            args?.cropHeight !== undefined
              ? {
                  xPct: args?.cropX !== undefined ? Number(args.cropX) : undefined,
                  yPct: args?.cropY !== undefined ? Number(args.cropY) : undefined,
                  widthPct: args?.cropWidth !== undefined ? Number(args.cropWidth) : undefined,
                  heightPct: args?.cropHeight !== undefined ? Number(args.cropHeight) : undefined,
                }
              : undefined,
          caption: args?.caption ? String(args.caption) : undefined,
        });
        if (!cropped.ok || !cropped.viewUrl) {
          return {
            ok: false,
            summary: cropped.error || 'Could not crop image',
            result: cropped,
          };
        }
        const label = String(args?.caption || 'Cropped Figure');
        return {
          ok: true,
          summary: `Cropped & fitted image${cropped.width ? ` (${cropped.width}x${cropped.height})` : ''}`,
          result: {
            ...cropped,
            markdownImage: `![${label}](${cropped.viewUrl})`,
          },
        };
      }

      if (toolName === 'insert_image_to_page') {
        const src = String(args?.imageUrl || '').trim();
        if (!src) {
          return { ok: false, summary: 'imageUrl is required', result: { error: 'Missing imageUrl' } };
        }
        options.onEvent?.({
          type: 'status',
          payload: { stage: 'writing', message: `Inserting image into WeDoc page...` },
        });
        const inserted = await this.insertImageIntoPage(user, workspaceId, {
          pageSlugOrId: args?.pageIdOrSlug ? String(args.pageIdOrSlug) : options.activePageSlug,
          imageUrl: src,
          alt: args?.alt ? String(args.alt) : undefined,
          width: args?.width !== undefined ? Number(args.width) : 720,
          align: (args?.align as any) || 'center',
          caption: args?.caption ? String(args.caption) : undefined,
        });
        if (!inserted.ok) {
          return {
            ok: false,
            summary: inserted.error || 'Could not insert image into page',
            result: inserted,
          };
        }
        return {
          ok: true,
          summary: `Inserted image into "${inserted.page?.title || 'WeDoc page'}"`,
          mutated: 'page',
          navigateTo: inserted.page?.navigateTo,
          result: inserted,
        };
      }

      if (toolName === 'extract_page_media') {
        if (!options.allowBrowser) {
          return { ok: false, summary: 'Browser access is off', result: { error: 'Enable Browser: On first.' } };
        }
        const rawUrl = String(args?.url || '').trim();
        options.onEvent?.({ type: 'status', payload: { stage: 'reading', message: `Extracting viewable images & media...` } });
        const media = await this.webResearchService.extractPageMedia(rawUrl);
        return {
          ok: media.ok,
          summary: media.ok
            ? `Found ${media.images.length} images and ${media.files.length} files`
            : media.error || 'Media extraction failed',
          result: media,
        };
      }

      if (toolName === 'browser_navigate' || toolName === 'browse_url') {
        const rawUrl = String(args?.url || '').trim();
        const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
        return runLiveBrowser('navigate', { url: normalizedUrl }, `Opened ${normalizedUrl}`);
      }

      if (toolName === 'browser_click') {
        const idx = Number(args?.index);
        return runLiveBrowser('click', { index: idx }, `Clicked element [${idx}]`);
      }

      if (toolName === 'browser_type') {
        const idx = Number(args?.index);
        const text = String(args?.text || '');
        const pressEnter = Boolean(args?.pressEnter);
        return runLiveBrowser(
          'type',
          { index: idx, text, pressEnter },
          `Typed "${text.slice(0, 32)}" into [${idx}]${pressEnter ? ' + Enter' : ''}`,
        );
      }

      if (toolName === 'browser_scroll') {
        const direction = String(args?.direction || 'down').toLowerCase() === 'up' ? 'up' : 'down';
        const pages = Number(args?.pages) || 0.85;
        return runLiveBrowser('scroll', { direction, pages }, `Scrolled ${direction}`);
      }

      if (toolName === 'browser_press_key') {
        const key = String(args?.key || 'Enter');
        return runLiveBrowser('press_key', { key }, `Pressed ${key}`);
      }

      if (toolName === 'browser_back') {
        return runLiveBrowser('back', {}, 'Navigated back');
      }

      if (toolName === 'browser_inspect') {
        return runLiveBrowser('inspect', {}, 'Inspected live webpage');
      }

      if (toolName === 'browser_extract') {
        return runLiveBrowser('extract', {}, 'Extracted live webpage content');
      }

      return {
        ok: false,
        summary: `Unknown tool "${toolName}"`,
        result: { error: `Unknown tool "${toolName}"` },
      };
    } catch (err: any) {
      return {
        ok: false,
        summary: `${toolName} failed: ${err?.message || 'Error'}`,
        result: { error: err?.message || 'Tool execution failed' },
      };
    }
  }

  private async callProviderOnce(params: {
    cfg: WedocAiConfigDto;
    systemPrompt: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    tools: AgentToolSchema[];
    useNativeTools: boolean;
    attachedImages?: Array<{ base64: string; mimeType: string; name?: string }>;
  }): Promise<{
    text: string;
    toolCalls: Array<{ tool: string; args: Record<string, any> }>;
  }> {
    const { cfg, systemPrompt, messages, tools, useNativeTools } = params;
    const attachedImages = (params.attachedImages || []).filter((im) => im && im.base64);
    const provider = cfg.provider || 'ollama';
    const lastUserIdx = (() => {
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === 'user') return i;
      }
      return -1;
    })();

    if (provider === 'ollama') {
      const base = String(cfg.ollamaUrl || 'http://localhost:11434').replace(/\/+$/, '');
      const model = cfg.ollamaModel || 'llama3.2';
      const ollamaTools = useNativeTools
        ? tools.map((t) => ({
            type: 'function',
            function: {
              name: t.name,
              description: t.description,
              parameters: t.parameters,
            },
          }))
        : undefined;

      const sendReq = async (includeTools: boolean, includeImages: boolean) => {
        const mapped = messages.map((m, idx) =>
          includeImages && idx === lastUserIdx && attachedImages.length > 0
            ? { role: m.role, content: m.content, images: attachedImages.map((im) => im.base64) }
            : m,
        );
        const body: any = {
          model,
          stream: false,
          messages: [{ role: 'system', content: systemPrompt }, ...mapped],
        };
        if (includeTools && ollamaTools && ollamaTools.length > 0) {
          body.tools = ollamaTools;
        }
        return fetch(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      };

      let res = await sendReq(useNativeTools, attachedImages.length > 0);
      if (!res.ok && res.status === 400 && attachedImages.length > 0) {
        res = await sendReq(useNativeTools, false);
      }
      // Graceful fallback for older Ollama models that don't support native `tools`
      if (!res.ok && res.status === 400 && useNativeTools) {
        res = await sendReq(false, false);
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(
          `Ollama error (${res.status}): ensure Ollama is running and model "${model}" is pulled. ${errBody.slice(0, 180)}`,
        );
      }
      const data = (await res.json()) as {
        message?: {
          content?: string;
          tool_calls?: Array<{ function?: { name?: string; arguments?: any } }>;
        };
      };
      const rawText = data?.message?.content || '';
      const nativeCalls = (data?.message?.tool_calls || [])
        .map((tc) => ({
          tool: tc?.function?.name || '',
          args:
            typeof tc?.function?.arguments === 'string'
              ? (() => {
                  try {
                    return JSON.parse(tc.function.arguments);
                  } catch {
                    return {};
                  }
                })()
              : tc?.function?.arguments || {},
        }))
        .filter((c) => Boolean(c.tool));
      const xmlCalls = parseXmlToolCalls(rawText);
      return {
        text: stripXmlToolCalls(rawText),
        toolCalls: nativeCalls.length > 0 ? nativeCalls : xmlCalls,
      };
    }

    if (provider === 'gemini') {
      if (!cfg.geminiApiKey) {
        throw new Error('Gemini API key is missing. Add your key in Providers settings.');
      }
      const model = cfg.geminiModel || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.geminiApiKey)}`;
      const body: any = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: messages.map((m, idx) => {
          const parts: any[] = [{ text: m.content }];
          if (idx === lastUserIdx && attachedImages.length > 0) {
            for (const im of attachedImages) {
              parts.push({ inlineData: { mimeType: im.mimeType, data: im.base64 } });
            }
          }
          return {
            role: m.role === 'assistant' ? 'model' : 'user',
            parts,
          };
        }),
      };
      if (useNativeTools && tools.length > 0) {
        body.tools = [
          {
            functionDeclarations: tools.map((t) => ({
              name: t.name,
              description: t.description,
              parameters: {
                type: 'OBJECT',
                properties: Object.fromEntries(
                  Object.entries(t.parameters.properties).map(([k, v]) => [
                    k,
                    {
                      type: v.type.toUpperCase(),
                      description: v.description,
                    },
                  ]),
                ),
                required: t.parameters.required || [],
              },
            })),
          },
        ];
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        throw new Error(`Gemini API error (${res.status}): ${errTxt.slice(0, 220)}`);
      }
      const data = (await res.json()) as any;
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const textParts = parts
        .filter((p: any) => typeof p?.text === 'string')
        .map((p: any) => p.text)
        .join('\n');
      const nativeCalls = parts
        .filter((p: any) => p?.functionCall?.name)
        .map((p: any) => ({
          tool: String(p.functionCall.name),
          args: p.functionCall.args || {},
        }));
      const xmlCalls = parseXmlToolCalls(textParts);
      return {
        text: stripXmlToolCalls(textParts),
        toolCalls: nativeCalls.length > 0 ? nativeCalls : xmlCalls,
      };
    }

    if (provider === 'anthropic') {
      if (!cfg.anthropicApiKey) {
        throw new Error('Anthropic API key is missing. Add your key in Providers settings.');
      }
      const model = cfg.anthropicModel || 'claude-sonnet-4-5-20250929';
      const body: any = {
        model,
        max_tokens: 2048,
        system: systemPrompt,
        messages: messages.map((m, idx) => {
          if (idx === lastUserIdx && attachedImages.length > 0) {
            return {
              role: m.role,
              content: [
                ...attachedImages.map((im) => ({
                  type: 'image',
                  source: { type: 'base64', media_type: im.mimeType, data: im.base64 },
                })),
                { type: 'text', text: m.content },
              ],
            };
          }
          return { role: m.role, content: m.content };
        }),
      };
      if (useNativeTools && tools.length > 0) {
        body.tools = tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters,
        }));
      }
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.anthropicApiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        throw new Error(`Claude API error (${res.status}): ${errTxt.slice(0, 220)}`);
      }
      const data = (await res.json()) as { content?: Array<any> };
      const blocks = data?.content || [];
      const text = blocks
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('\n');
      const nativeCalls = blocks
        .filter((c) => c.type === 'tool_use' && c.name)
        .map((c) => ({
          tool: String(c.name),
          args: c.input || {},
        }));
      const xmlCalls = parseXmlToolCalls(text);
      return {
        text: stripXmlToolCalls(text),
        toolCalls: nativeCalls.length > 0 ? nativeCalls : xmlCalls,
      };
    }

    // OpenAI / LM Studio / OpenAI-compatible
    const base = String(cfg.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const model = cfg.openaiModel || 'gpt-4o-mini';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cfg.openaiApiKey) headers.Authorization = `Bearer ${cfg.openaiApiKey}`;

    const buildOpenAiBody = (includeImages: boolean) => {
      const mapped = messages.map((m, idx) => {
        if (includeImages && idx === lastUserIdx && attachedImages.length > 0) {
          return {
            role: m.role,
            content: [
              { type: 'text', text: m.content },
              ...attachedImages.map((im) => ({
                type: 'image_url',
                image_url: { url: `data:${im.mimeType};base64,${im.base64}` },
              })),
            ],
          };
        }
        return m;
      });
      const b: any = {
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...mapped],
      };
      if (useNativeTools && tools.length > 0) {
        b.tools = tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }));
      }
      return b;
    };

    let res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildOpenAiBody(attachedImages.length > 0)),
    });
    if (!res.ok && res.status === 400 && attachedImages.length > 0) {
      res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildOpenAiBody(false)),
      });
    }
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw new Error(`OpenAI-compatible API error (${res.status}): ${errTxt.slice(0, 220)}`);
    }
    const data = (await res.json()) as any;
    const msg = data?.choices?.[0]?.message || {};
    const rawText = String(msg?.content || '');
    const nativeCalls = (msg?.tool_calls || [])
      .map((tc: any) => ({
        tool: tc?.function?.name || '',
        args:
          typeof tc?.function?.arguments === 'string'
            ? (() => {
                try {
                  return JSON.parse(tc.function.arguments);
                } catch {
                  return {};
                }
              })()
            : tc?.function?.arguments || {},
      }))
      .filter((c: any) => Boolean(c.tool));
    const xmlCalls = parseXmlToolCalls(rawText);
    return {
      text: stripXmlToolCalls(rawText),
      toolCalls: nativeCalls.length > 0 ? nativeCalls : xmlCalls,
    };
  }

  async chatWithWorkspace(
    user: User,
    workspaceId: string,
    params: {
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
      onEvent?: (ev: WedocAgentStreamEvent) => void;
    },
  ) {
    const onEvent = params.onEvent;
    const allowBrowser = params.allowBrowser !== false;
    const liveBrowserAvailable = Boolean(params.liveBrowserAvailable);
    const sessionId = params.sessionId || `sess-${Date.now()}`;
    const enableTools = params.enableTools !== false;

    onEvent?.({
      type: 'status',
      payload: { stage: 'context', message: 'Reading workspace context and active skills...' },
    });

    const spaces = await this.resolveUserSpaces(user.id, workspaceId);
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
      : params.activePageSlug
        ? pages.find((p) => p.slugId === params.activePageSlug)
        : undefined;

    if (activePage) {
      contextSections.push(
        `### Active Open Page: "${activePage.title || 'Untitled'}" (slugId: ${activePage.slugId}, space: ${spaceById.get(activePage.spaceId)?.slug || ''})\n${String(activePage.textContent || '').slice(0, 4200)}`,
      );
      sources.push({
        id: activePage.id,
        title: activePage.title || 'Untitled',
        slugId: activePage.slugId,
        spaceSlug: spaceById.get(activePage.spaceId)?.slug || '',
      });
    }

    // Prepare attached user images for multimodal vision AND local workspace reference
    const resolvedVisionImages: Array<{ base64: string; mimeType: string; name?: string; viewUrl?: string }> = [];
    if (Array.isArray(params.attachedImages) && params.attachedImages.length > 0) {
      for (const att of params.attachedImages.slice(0, 4)) {
        let base64 = '';
        let mimeType = att.mimeType || 'image/png';
        let viewUrl = att.viewUrl || '';
        if (att.dataUrl && att.dataUrl.startsWith('data:image/')) {
          const m = att.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
          if (m) {
            mimeType = m[1];
            base64 = m[2].replace(/\s+/g, '');
            if (!viewUrl) {
              const saved = this.webResearchService.saveScreenshotDataUrl(
                att.dataUrl,
                att.name || 'chat-upload',
                '',
                'Uploads',
              );
              if (saved.ok && saved.viewUrl) viewUrl = saved.viewUrl;
            }
          }
        } else if (viewUrl.startsWith('/api/wedoc/media/')) {
          const fname = viewUrl.replace(/^\/api\/wedoc\/media\//, '').split('?')[0];
          const fp = this.webResearchService.resolveMediaFilePath(fname);
          if (fp) {
            try {
              const buf = require('fs').readFileSync(fp);
              base64 = buf.toString('base64');
              if (fp.endsWith('.jpg') || fp.endsWith('.jpeg')) mimeType = 'image/jpeg';
              else if (fp.endsWith('.webp')) mimeType = 'image/webp';
              else if (fp.endsWith('.gif')) mimeType = 'image/gif';
            } catch {}
          }
        }
        if (base64) {
          resolvedVisionImages.push({ base64, mimeType, name: att.name, viewUrl });
        }
      }
      if (resolvedVisionImages.length > 0) {
        contextSections.push(
          `### User Attached Images in This Message:\n${resolvedVisionImages
            .map((im, i) => `- Image ${i + 1} (${im.name || 'attached image'}): ${im.viewUrl || '(inline)'}`)
            .join('\n')}\nYou can inspect these images directly, crop/fit them with \`crop_fit_image\`, or insert them into a page with \`insert_image_to_page\`.`,
        );
      }
    }

    if (params.browserContext?.url) {
      contextSections.push(
        `### Currently Open in WeDoc Live Browser: "${params.browserContext.title || params.browserContext.url}" (${params.browserContext.url})\n${String(params.browserContext.content || '').slice(0, 3200)}`,
      );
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
          `### Related Page: "${p.title || 'Untitled'}" (slugId: ${p.slugId}, space: ${spaceById.get(p.spaceId)?.slug || ''})\n${String(p.textContent || '').slice(0, 1500)}`,
        );
        sources.push({
          id: p.id,
          title: p.title || 'Untitled',
          slugId: p.slugId,
          spaceSlug: spaceById.get(p.spaceId)?.slug || '',
        });
      }
    }

    // Load active user & built-in AI skills
    const enabledSkills: WedocAiSkill[] = this.skillsService.getEnabledSkills();
    const promptLower = String(params.prompt || '').toLowerCase();
    const prioritizedSkills = [...enabledSkills].sort((a, b) => {
      const aHit = a.triggers.some((t) => promptLower.includes(t.toLowerCase())) ? 1 : 0;
      const bHit = b.triggers.some((t) => promptLower.includes(t.toLowerCase())) ? 1 : 0;
      return bHit - aHit;
    });
    const activeSkillsForPrompt = prioritizedSkills.slice(0, 6);

    const browserToolNames = new Set([
      'deep_web_research',
      'web_search',
      'browse_url',
      'browser_navigate',
      'browser_click',
      'browser_type',
      'browser_scroll',
      'browser_press_key',
      'browser_back',
      'browser_inspect',
      'browser_extract',
      'take_web_screenshot',
      'download_web_file',
      'find_web_images',
      'extract_page_media',
    ]);
    const availableTools = enableTools
      ? AGENT_TOOLS.filter((t) => allowBrowser || !browserToolNames.has(t.name))
      : [];

    const spaceSummary = spaces
      .map((s) => `- ${s.name} (slug: ${s.slug})`)
      .join('\n');

    const toolProtocolInstructions =
      availableTools.length > 0
        ? [
            '\n--- WEDOC SUPERPOWER TOOLS ---',
            'You can take real actions directly inside WeDoc and the WeDoc Live Research Browser.',
            'Available tools:',
            ...availableTools.map((t) => {
              const propKeys = Object.keys(t.parameters.properties).join(', ');
              return `- ${t.name}(${propKeys}): ${t.description}`;
            }),
            'You may call tools via native function calling OR by outputting one or more blocks in this exact format:',
            '<wedoc_tool>{"tool":"tool_name","args":{...}}</wedoc_tool>',
            'Rules:',
            '- Whenever the user asks you to create a space, create/edit/move/delete a page, create a workspace, or browse/research ANY website online, EXECUTE the tools directly instead of only describing how.',
            '- PRIMARY BROWSING ENGINE (browser-use): For ANY web research, browsing live websites, looking up current facts, or finding viewable web images, ALWAYS call `deep_web_research(task, startUrl?)` FIRST! It runs real browser-use 1.0 ultrafast Chrome with a persistent desktop profile, zero-wall search(), human-like clicking/typing/scrolling, live viewport streaming into the WeDoc Browser panel, and real image extraction.',
            '- Only use the low-level `browser_navigate` / `browser_click` / `browser_type` / `browser_extract` tools when the user explicitly asks you to interact with the specific webpage already open in their manual browser tab.',
            '- If a website displays a sign-in screen or CAPTCHA/human verification check, stop immediately and ask the user to complete it inside the WeDoc Browser panel, then continue.',
            '- NON-DESTRUCTIVE SAFETY: NEVER delete pages/spaces or clear/overwrite existing writing on a page without explicit user permission. Always use update_page with operation: "append" when adding new work or research to an existing page.',
            '- RESEARCH RULES: Before browsing, state a brief plan (<=5 steps) and what "done" means. Respect hard limits (max 15 steps, max 3 searches, max 5 pages opened, max 2 retries). Stop immediately on loops, captchas, or login walls and report findings + sources + confidence. Do NOT auto-create or edit WeDoc pages during pure research unless the user explicitly asks to save.',
            '- VIEWABLE MEDIA, GENERATION & PAGE FITTING:\n' +
              '  1. When the user asks for information WITH images, ALWAYS call `find_web_images(query)` first — it returns verified, pre-localized `/api/wedoc/media/...` URLs (`viewUrl` / `markdownImage`) that are guaranteed to display in Chat and on WeDoc pages. NEVER invent or guess external image URLs.\n' +
              '  2. When the user asks you to GENERATE an image for their chat or work page, call `generate_image(prompt, aspectRatio?, fitWidth?, caption?)`. If the active provider does not support raster image generation (`modelSupportsImageGeneration: false`), clearly explain that and offer either `create_svg_visual(title, svgCode)` for crisp diagrams/illustrations/charts OR `find_web_images(query)` for real photos.\n' +
              '  3. To crop and fit ANY image cleanly to a WeDoc work page (banner `16:9`, article figure `4:3`, photo `3:2`, square `1:1`, wide header `2:1`, custom crop region, and page width `full`/`medium`/`compact`), call `crop_fit_image(...)` and then `insert_image_to_page(...)` (or embed the returned `/api/wedoc/media/...` URL inside `create_page`/`update_page`).\n' +
              '  4. Always include the returned `![caption](/api/wedoc/media/...)` right inside your final chat reply so the user immediately sees the image in Chat as well as on their page!',
            '- Never invent tool results; wait for the tool result before summarizing.',
            '- Do not use emojis in your responses or generated pages.',
          ].join('\n')
        : '';

    const skillsInstructions =
      activeSkillsForPrompt.length > 0
        ? [
            '\n--- ACTIVE AI SKILLS ---',
            ...activeSkillsForPrompt.map(
              (s) => `### Skill: ${s.name} [${s.category}]\n${s.instructions.slice(0, 900)}`,
            ),
          ].join('\n\n')
        : '';

    const systemPrompt = [
      'You are WeDoc AI, a superpowered autonomous workspace assistant and web researcher embedded natively inside WeDoc.',
      'You can read, create, edit, move, and organize Spaces, Pages, and local Workspaces, and research live websites in the built-in browser.',
      'Respond concisely in clean Markdown with zero emojis.',
      spaces.length > 0 ? `\n--- WORKSPACE SPACES ---\n${spaceSummary}` : '',
      params.workMemory ? `\n--- PRIOR WORK IN THIS SESSION ---\n${String(params.workMemory).slice(0, 2200)}` : '',
      skillsInstructions,
      toolProtocolInstructions,
      contextSections.length > 0
        ? `\n--- WORKSPACE CONTEXT ---\n${contextSections.join('\n\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const cfg = params.config || {};
    const conversation: Array<{ role: 'user' | 'assistant'; content: string }> = [
      ...(params.history || [])
        .slice(-14)
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: String(m.content || ''),
        })),
      { role: 'user', content: params.prompt },
    ];

    const actions: WedocAgentActionRecord[] = [];
    const visitedUrls: Array<{ url: string; title: string; excerpt?: string }> = [];
    let finalReply = '';
    const maxSteps = enableTools ? 15 : 1;
    let searchCount = 0;
    let pagesOpenedCount = 0;
    const seenToolSignatures = new Set<string>();
    let stopReason: 'completed' | 'limit_reached' | 'loop_detected' = 'completed';

    for (let step = 0; step < maxSteps; step++) {
      onEvent?.({
        type: 'status',
        payload: {
          stage: step === 0 ? 'planning' : 'writing',
          message:
            step === 0
              ? 'Planning approach...'
              : `Writing response (step ${step + 1}/${maxSteps})...`,
        },
      });

      const turn = await this.callProviderOnce({
        cfg,
        systemPrompt,
        messages: conversation,
        tools: availableTools,
        useNativeTools: availableTools.length > 0,
        attachedImages: step === 0 ? resolvedVisionImages : undefined,
      });

      if (!turn.toolCalls || turn.toolCalls.length === 0) {
        finalReply = turn.text;
        break;
      }

      // Execute requested tool calls with hard anti-loop & resource limits
      const stepFeedback: string[] = [];
      let hardStopped = false;
      for (const call of turn.toolCalls.slice(0, 4)) {
        const sig = `${call.tool}:${JSON.stringify(call.args || {})}`;
        const actionId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

        if (seenToolSignatures.has(sig)) {
          stopReason = 'loop_detected';
          stepFeedback.push(
            `LOOP DETECTED: You already executed ${call.tool} with identical arguments. Stop browsing immediately and present your Stop & Report summary with current findings, sources, confidence, and what is missing.`,
          );
          hardStopped = true;
          continue;
        }
        seenToolSignatures.add(sig);

        if (call.tool === 'web_search') {
          searchCount += 1;
          if (searchCount > 3) {
            stopReason = 'limit_reached';
            stepFeedback.push(
              'HARD LIMIT REACHED: Maximum 3 web searches per task reached. Stop searching and write your concise Stop & Report summary now.',
            );
            hardStopped = true;
            continue;
          }
        }
        if (call.tool === 'browser_navigate' || call.tool === 'browse_url') {
          pagesOpenedCount += 1;
          if (pagesOpenedCount > 5) {
            stopReason = 'limit_reached';
            stepFeedback.push(
              'HARD LIMIT REACHED: Maximum 5 webpages opened per task reached. Stop opening pages and write your concise Stop & Report summary now.',
            );
            hardStopped = true;
            continue;
          }
        }

        const stageLabel =
          call.tool === 'web_search' || call.tool === 'deep_web_research'
            ? 'Searching web...'
            : call.tool === 'find_web_images'
              ? 'Finding verified images...'
              : call.tool === 'generate_image' || call.tool === 'create_svg_visual'
                ? 'Generating visual...'
                : call.tool === 'crop_fit_image'
                  ? 'Cropping & fitting image...'
                  : call.tool === 'insert_image_to_page'
                    ? 'Inserting image into page...'
                    : call.tool.startsWith('browser_') || call.tool === 'browse_url' || call.tool === 'read_page'
                      ? 'Reading page...'
                      : call.tool === 'take_web_screenshot'
                        ? 'Taking screenshot...'
                        : call.tool === 'download_web_file'
                          ? 'Downloading file...'
                          : call.tool === 'create_page' || call.tool === 'update_page'
                            ? 'Writing to WeDoc...'
                            : `Running ${call.tool}...`;

        onEvent?.({
          type: 'status',
          payload: { stage: call.tool, message: stageLabel },
        });
        onEvent?.({
          type: 'tool_start',
          payload: {
            id: actionId,
            tool: call.tool,
            args: call.args,
            summary: stageLabel,
          },
        });

        const execRes = await this.executeAgentTool(user, workspaceId, call.tool, call.args, {
          allowBrowser,
          liveBrowserAvailable,
          sessionId,
          config: cfg,
          skillsContext: skillsInstructions,
          history: conversation.slice(-12),
          workMemory: params.workMemory,
          workspaceContext: contextSections.slice(0, 2).join('\n\n'),
          activePageSlug: params.activePageSlug,
          onEvent,
          visitedUrls,
        });

        const record: WedocAgentActionRecord = {
          id: actionId,
          tool: call.tool,
          args: call.args,
          ok: execRes.ok,
          summary: execRes.summary,
          navigateTo: execRes.navigateTo,
          mutated: execRes.mutated,
          clientAction: execRes.clientAction,
        };
        actions.push(record);

        onEvent?.({
          type: 'tool_result',
          payload: record,
        });

        stepFeedback.push(
          `Tool "${call.tool}" (${execRes.ok ? 'OK' : 'ERROR'}): ${JSON.stringify(execRes.result).slice(0, 4500)}`,
        );
      }

      conversation.push({
        role: 'assistant',
        content:
          turn.text ||
          turn.toolCalls
            .map((c) => `<wedoc_tool>${JSON.stringify({ tool: c.tool, args: c.args })}</wedoc_tool>`)
            .join('\n'),
      });
      conversation.push({
        role: 'user',
        content: [
          'Tool execution results:',
          ...stepFeedback,
          'Continue with the next tool if needed, or provide a clear final answer summarizing what you did and any links/citations.',
        ].join('\n\n'),
      });

      // If this was the last allowed step, synthesize a clean fallback summary
      if (step === maxSteps - 1) {
        finalReply =
          turn.text ||
          `Completed ${actions.length} action${actions.length === 1 ? '' : 's'}:\n${actions.map((a) => `- ${a.summary}`).join('\n')}`;
      }
    }

    // Always verify & localize any external image URLs in the final chat reply so images NEVER fail in Chat!
    const materializedReply = finalReply.trim()
      ? await this.webResearchService
          .materializeMarkdownImages(finalReply.trim())
          .catch(() => finalReply.trim())
      : 'Done.';

    const resultPayload = {
      ok: true,
      reply: materializedReply,
      stopReason,
      sources,
      actions,
      visitedUrls,
      skillsUsed: activeSkillsForPrompt.map((s) => s.name),
    };

    onEvent?.({ type: 'done', payload: resultPayload });
    return resultPayload;
  }

  async getLanInfo() {
    const nets = os.networkInterfaces();
    let lanIp = '127.0.0.1';
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === 'IPv4' && !net.internal) {
          lanIp = net.address;
          break;
        }
      }
      if (lanIp !== '127.0.0.1') break;
    }
    const port = Number(process.env.PORT || 3000);
    const url = `http://${lanIp}:${port}`;
    const qrDataUrl = await QRCode.toDataURL(url, {
      margin: 1,
      width: 220,
      color: { dark: '#000000', light: '#ffffff' },
    });
    return { ip: lanIp, port, url, qrDataUrl };
  }
}
