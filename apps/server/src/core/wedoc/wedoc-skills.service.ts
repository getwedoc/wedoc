import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export type WedocSkillCategory =
  | 'research'
  | 'writing'
  | 'editing'
  | 'workspace'
  | 'custom';

export interface WedocAiSkill {
  id: string;
  slug: string;
  name: string;
  category: WedocSkillCategory;
  description: string;
  instructions: string;
  triggers: string[];
  enabled: boolean;
  isDefault: boolean;
  sourceFile?: string;
  updatedAt: string;
}

const DEFAULT_SKILLS: Omit<WedocAiSkill, 'updatedAt'>[] = [
  {
    id: 'builtin-deep-web-research',
    slug: 'wedoc-browser-research-skill',
    name: 'WeDoc Browser Research Skill',
    category: 'research',
    description:
      'Anti-loop web research protocol with strict step/search/page limits, viewable images & media citations, web screenshots, workspace file downloads, and approval-first saving.',
    triggers: ['research', 'investigate', 'find sources', 'compare', 'literature', 'study', 'browse', 'web', 'screenshot', 'download', 'image', 'picture'],
    enabled: true,
    isDefault: true,
    instructions: [
      'Follow these rules on every browser task. They exist to stop loops and keep research authoritative:',
      '1. Plan before acting: Write a plan of at most 5 steps, the single question you are answering, and a clear definition of "done" before the first browser action.',
      '2. Hard limits (never exceed): Maximum 15 steps, maximum 3 searches, maximum 5 pages opened, maximum 2 retries per action. When any limit is reached, stop and report immediately.',
      '3. DIVERSE AUTHORITATIVE SOURCES (NEVER WIKIPEDIA-ONLY): Do NOT conduct serious research on Wikipedia alone! Always inspect primary & authoritative websites: peer-reviewed journals (Europe PMC, PubMed, OpenAlex, CrossRef, arXiv), clinical registries (ClinicalTrials.gov), official university/medical/government/documentation websites, and specialist publications. Wikipedia may be used at most once for quick background — NEVER as your main or sole source.',
      '4. Loop detection: Stop immediately if you are about to repeat an action (same URL, search, click, or scroll), if 2 steps in a row produce no new info, or if a captcha, consent wall, login wall, or "unusual traffic" page appears.',
      '5. Verified Viewable Images, Screenshots & Downloads: ALWAYS use `find_web_images` (or `find_images()` / `extract_images()` in browser-use) to obtain verified, direct, downloadable image URLs. NEVER put a webpage/HTML URL (such as researchgate.net/figure/...) inside `![caption](url)`. Use `take_web_screenshot` to capture live webpage visuals and `download_web_file` to save papers/PDFs/assets into the user workspace.',
      '6. Stop and report: Give (a) Short structured findings, (b) Sources (every URL used), (c) Confidence (high/medium/low and why), (d) What is missing & why if stopped early.',
      '7. Saving to WeDoc: Do NOT create, edit, or delete pages during research without user approval. Return findings first; when saving is approved, include source URLs and today\'s date. For medical/health topics, clearly state that information must be verified against original sources before relying on it.',
    ].join('\n'),
  },
  {
    id: 'builtin-browser-use-official',
    slug: 'browser-use',
    name: 'Browser Use CDP Control Skill',
    category: 'research',
    description:
      'Official bundled browser-use skill for direct CDP human-like web control: accessibility-tree targeting, live JS/DOM extraction, coordinate clicks, multi-website research, and verified media discovery.',
    triggers: ['browser', 'website', 'browse', 'click', 'search', 'research', 'scrape', 'open', 'site', 'url', 'navigate', 'web'],
    enabled: true,
    isDefault: true,
    sourceFile: 'packages/wedoc-browser-use/browser_use/skills/browser-use/SKILL.md',
    instructions: [
      'Official Browser Use CDP Workflow (bundled with WeDoc browser-use 1.0):',
      '1. Use `search(query)` first to discover real authoritative target URLs across peer-reviewed journals (Europe PMC, OpenAlex, CrossRef, arXiv), ClinicalTrials.gov, tech/news sites, and official domains — never open google.com/search in Chrome.',
      '2. Open real target websites directly in Chrome with `goto_url(url); bu.state()`. `bu.state()` returns clean page text plus Chrome accessibility backendNodeIds `[id] role "name"`.',
      '3. Interact like a human using `bu.click(id)`, `bu.type(id, text, enter=True)`, `scroll(720, 450, dy=650)`, and raw CDP (`cdp("Accessibility.getFullAXTree")`, `cdp("DOM.getBoxModel", backendNodeId=n)`, `click_at_xy(x, y)`). Always verify outcomes after clicks or navigation.',
      '4. Prefer reading visible content with `bu.state()` or targeted `js(...)` over dumping huge HTML. Use `wait_for_load()` or `wait_for_element(selector)` instead of blind sleeps.',
      '5. For real viewable diagrams and images, call `find_images(query)` (Wikimedia Commons + Openverse) or `extract_images()` on the rendered page. Only embed direct verified image URLs.',
      '6. Login walls, paywalls, and CAPTCHA/Cloudflare human-verification challenges: stop immediately and report clearly to the user — never attempt to bypass human verification.',
      '7. Never stick to a single source like Wikipedia; cross-check across 2-4 distinct authoritative websites and cite every URL used.',
    ].join('\n'),
  },
  {
    id: 'builtin-safe-editing-guard',
    slug: 'safe-non-destructive-editing',
    name: 'Safe Non-Destructive Editing Guard',
    category: 'editing',
    description:
      'Protects existing user writing: never deletes work or clears a page without explicit permission; always appends new research cleanly below existing content.',
    triggers: ['edit', 'add', 'append', 'update', 'write', 'page', 'delete', 'save', 'research', 'notes'],
    enabled: true,
    isDefault: true,
    instructions: [
      'STRICT NON-DESTRUCTIVE WORKSPACE RULES (ALWAYS OBEY):',
      '1. NEVER delete previous work, existing writing, pages, or spaces without explicit permission from the user.',
      '2. When writing or adding something new to an existing page, NEVER clear or overwrite the existing content unless the user explicitly asks to replace/clear it.',
      '3. Adding new work or research to a page ALWAYS means appending cleanly below the existing content (operation: "append") while preserving 100% of prior writing intact.',
      '4. Before any destructive replace or delete, ask the user for explicit confirmation first.',
    ].join('\n'),
  },
  {
    id: 'builtin-executive-technical-writer',
    slug: 'executive-technical-writer',
    name: 'Executive & Technical Writer',
    category: 'writing',
    description:
      'Drafts publication-ready WeDoc pages, specs, SOPs, and articles with crisp hierarchy, tables, callouts, and concrete next steps.',
    triggers: ['write', 'draft', 'document', 'spec', 'proposal', 'guide', 'article', 'sop', 'create page'],
    enabled: true,
    isDefault: true,
    instructions: [
      'When writing or drafting new documentation or pages:',
      '1. Structure every document with clear H2/H3 headings, concise opening summary, scannable bullet lists, and Markdown tables when comparing options or timelines.',
      '2. Use crisp, direct prose — avoid filler, clichés, and emojis.',
      '3. When writing directly to WeDoc via create_page or update_page, produce rich clean Markdown (headings, bold key terms, fenced code blocks, task checklists) ready for immediate reading.',
    ].join('\n'),
  },
  {
    id: 'builtin-precision-editor',
    slug: 'precision-editor',
    name: 'Precision Editor & Proofreader',
    category: 'editing',
    description:
      'Reads existing WeDoc pages, tightens structure, fixes grammar and clarity, preserves author intent, and applies clean direct edits.',
    triggers: ['edit', 'rewrite', 'polish', 'improve', 'fix', 'proofread', 'refine', 'tighten', 'clean up'],
    enabled: true,
    isDefault: true,
    instructions: [
      'When editing or improving an existing WeDoc page:',
      '1. Always read_page first so you see the exact current title and content before modifying anything.',
      '2. Preserve all factual data, code blocks, citations, and key technical terminology while tightening weak phrasing, fixing grammar, and improving heading hierarchy.',
      '3. Apply the revision directly with update_page (using operation: "replace" for full rewrites or "append" for additions) and summarize exactly what changed.',
    ].join('\n'),
  },
  {
    id: 'builtin-workspace-architect',
    slug: 'workspace-architect',
    name: 'Knowledge Architect & Organizer',
    category: 'workspace',
    description:
      'Designs clean Space hierarchies, organizes scattered pages, extracts action items, and creates isolated local workspaces on demand.',
    triggers: ['organize', 'space', 'folder', 'workspace', 'structure', 'move', 'action items', 'knowledge graph'],
    enabled: true,
    isDefault: true,
    instructions: [
      'When organizing a workspace or building a new knowledge base:',
      '1. Inspect list_spaces and list_pages first so you never create duplicate spaces or overwrite existing work.',
      '2. Propose or build logical, minimal Space structures with clear naming and clean starter pages.',
      '3. Use create_space, create_page, move_page, and create_workspace decisively when the user asks you to set up or reorganize their work.',
    ].join('\n'),
  },
  {
    id: 'builtin-study-guide-distiller',
    slug: 'study-guide-distiller',
    name: 'Study Guide & Lecture Distiller',
    category: 'research',
    description:
      'Converts dense lecture slides, PDFs, and notes in WeDoc into structured study guides, concept breakdowns, key definitions, and practice questions.',
    triggers: ['lecture', 'course', 'exam', 'study', 'flashcards', 'quiz', 'summarize', 'notes', 'pdf'],
    enabled: true,
    isDefault: true,
    instructions: [
      'When turning lecture notes, slides, or PDFs into study material:',
      '1. Read the active or referenced page carefully via read_page or workspace RAG context.',
      '2. Organize output into: Core Concepts & Definitions, Intuition & Examples, Common Pitfalls, and 5-8 Self-Test Questions with concise answers.',
      '3. Offer or directly save the study guide as a neatly titled child or sibling page in the same course Space.',
    ].join('\n'),
  },
];

@Injectable()
export class WedocSkillsService {
  private skillsFilePath: string;

  constructor() {
    this.skillsFilePath = this.resolveSkillsFilePath();
  }

  private resolveSkillsFilePath(): string {
    if (process.env.WEDOC_SKILLS_PATH) {
      return process.env.WEDOC_SKILLS_PATH;
    }
    const macSupport = path.join(
      os.homedir(),
      'Library',
      'Application Support',
      'WeDoc',
    );
    try {
      if (process.platform === 'darwin') {
        fs.mkdirSync(macSupport, { recursive: true });
        return path.join(macSupport, 'ai-skills.json');
      }
    } catch {}
    const fallbackDir = path.join(os.homedir(), '.wedoc');
    try {
      fs.mkdirSync(fallbackDir, { recursive: true });
      return path.join(fallbackDir, 'ai-skills.json');
    } catch {
      return path.join(os.tmpdir(), 'wedoc-ai-skills.json');
    }
  }

  private buildDefaults(): WedocAiSkill[] {
    const now = new Date().toISOString();
    return DEFAULT_SKILLS.map((s) => ({ ...s, updatedAt: now }));
  }

  private readStore(): WedocAiSkill[] {
    const defaults = this.buildDefaults();
    try {
      if (!fs.existsSync(this.skillsFilePath)) {
        this.writeStore(defaults);
        return defaults;
      }
      const raw = JSON.parse(fs.readFileSync(this.skillsFilePath, 'utf8'));
      const saved: WedocAiSkill[] = Array.isArray(raw) ? raw : [];
      const byId = new Map<string, WedocAiSkill>();
      for (const def of defaults) {
        byId.set(def.id, def);
      }
      for (const item of saved) {
        if (!item || !item.id || !item.name) continue;
        const existingDef = byId.get(item.id);
        if (existingDef && existingDef.isDefault) {
          // Keep latest upgraded built-in instructions while preserving user's enabled toggle
          byId.set(item.id, {
            ...existingDef,
            enabled: item.enabled !== false,
          });
        } else {
          byId.set(item.id, {
            ...item,
            triggers: Array.isArray(item.triggers) ? item.triggers : [],
            enabled: item.enabled !== false,
            isDefault: Boolean(item.isDefault),
          });
        }
      }
      return Array.from(byId.values());
    } catch {
      return defaults;
    }
  }

  private writeStore(skills: WedocAiSkill[]): void {
    try {
      fs.mkdirSync(path.dirname(this.skillsFilePath), { recursive: true });
      fs.writeFileSync(this.skillsFilePath, JSON.stringify(skills, null, 2), 'utf8');
    } catch {}
  }

  listSkills(): WedocAiSkill[] {
    return this.readStore();
  }

  getEnabledSkills(): WedocAiSkill[] {
    return this.readStore().filter((s) => s.enabled);
  }

  upsertSkill(input: Partial<WedocAiSkill>): WedocAiSkill {
    const skills = this.readStore();
    const now = new Date().toISOString();
    const cleanName = String(input.name || 'Untitled Skill').trim().slice(0, 90);
    const slug =
      String(input.slug || cleanName)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || `skill-${Date.now()}`;

    const category: WedocSkillCategory =
      input.category &&
      ['research', 'writing', 'editing', 'workspace', 'custom'].includes(
        input.category,
      )
        ? input.category
        : 'custom';

    const existingIdx = input.id
      ? skills.findIndex((s) => s.id === input.id)
      : skills.findIndex((s) => s.slug === slug && !s.isDefault);

    const record: WedocAiSkill = {
      id:
        existingIdx >= 0
          ? skills[existingIdx].id
          : input.id || `custom-${crypto.randomUUID().slice(0, 8)}`,
      slug,
      name: cleanName,
      category,
      description: String(input.description || '').trim().slice(0, 400),
      instructions: String(input.instructions || '').trim(),
      triggers: Array.isArray(input.triggers)
        ? input.triggers.map((t) => String(t).trim()).filter(Boolean).slice(0, 20)
        : [],
      enabled: input.enabled !== false,
      isDefault: existingIdx >= 0 ? skills[existingIdx].isDefault : false,
      sourceFile: input.sourceFile,
      updatedAt: now,
    };

    if (existingIdx >= 0) {
      skills[existingIdx] = record;
    } else {
      skills.push(record);
    }
    this.writeStore(skills);
    return record;
  }

  toggleSkill(id: string, enabled?: boolean): WedocAiSkill | null {
    const skills = this.readStore();
    const target = skills.find((s) => s.id === id);
    if (!target) return null;
    target.enabled = typeof enabled === 'boolean' ? enabled : !target.enabled;
    target.updatedAt = new Date().toISOString();
    this.writeStore(skills);
    return target;
  }

  deleteSkill(id: string): { ok: boolean; error?: string } {
    const skills = this.readStore();
    const target = skills.find((s) => s.id === id);
    if (!target) return { ok: false, error: 'Skill not found.' };
    if (target.isDefault) {
      target.enabled = false;
      target.updatedAt = new Date().toISOString();
      this.writeStore(skills);
      return { ok: true };
    }
    const next = skills.filter((s) => s.id !== id);
    this.writeStore(next);
    return { ok: true };
  }

  /**
   * Import one or more skills from SKILL.md (with YAML frontmatter), plain Markdown/text, or JSON.
   */
  importFromContent(
    rawContent: string,
    fileName = 'imported-skill.md',
  ): { ok: boolean; imported: WedocAiSkill[]; error?: string } {
    const text = String(rawContent || '').trim();
    if (!text) {
      return { ok: false, imported: [], error: 'File content is empty.' };
    }

    // 1. Try JSON bundle or single JSON skill object
    if (fileName.toLowerCase().endsWith('.json') || text.startsWith('{') || text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed.skills)
            ? parsed.skills
            : [parsed];
        const imported: WedocAiSkill[] = [];
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const instructions = String(
            item.instructions || item.prompt || item.content || item.body || '',
          ).trim();
          if (!instructions) continue;
          imported.push(
            this.upsertSkill({
              name: item.name || item.title || path.basename(fileName, path.extname(fileName)),
              description: item.description || item.summary || 'Imported custom skill.',
              category: item.category || 'custom',
              triggers: Array.isArray(item.triggers)
                ? item.triggers
                : Array.isArray(item.tags)
                  ? item.tags
                  : [],
              instructions,
              enabled: true,
              sourceFile: fileName,
            }),
          );
        }
        if (imported.length > 0) {
          return { ok: true, imported };
        }
      } catch {
        // Fall through to markdown parser
      }
    }

    // 2. Parse SKILL.md YAML frontmatter + Markdown body
    let name = path
      .basename(fileName, path.extname(fileName))
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (m) => m.toUpperCase());
    if (name.toLowerCase() === 'skill') {
      name = 'Imported Agent Skill';
    }
    let description = '';
    let category: WedocSkillCategory = 'custom';
    let triggers: string[] = [];
    let body = text;

    const fmMatch = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n([\s\S]*)$/);
    if (fmMatch) {
      const fm = fmMatch[1];
      body = fmMatch[2].trim();
      const getField = (key: string) => {
        const re = new RegExp(`^${key}\\s*:\\s*(.+)$`, 'im');
        const m = fm.match(re);
        return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
      };
      const fmName = getField('name') || getField('title');
      if (fmName) name = fmName;
      const fmDesc = getField('description');
      if (fmDesc) description = fmDesc;
      const fmCat = getField('category').toLowerCase();
      if (['research', 'writing', 'editing', 'workspace', 'custom'].includes(fmCat)) {
        category = fmCat as WedocSkillCategory;
      }
      const fmTriggers = getField('triggers') || getField('tags');
      if (fmTriggers) {
        triggers = fmTriggers
          .replace(/^\[|\]$/g, '')
          .split(',')
          .map((t) => t.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
      }
    }

    // Fallback: extract H1 heading as name if still generic
    const h1Match = body.match(/^#\s+(.+)$/m);
    if (h1Match && (name === 'Imported Agent Skill' || !fmMatch)) {
      name = h1Match[1].trim().slice(0, 90);
    }

    if (!description) {
      const firstPara = body
        .replace(/^#.*$/gm, '')
        .split(/\r?\n\r?\n/)
        .map((p) => p.replace(/\s+/g, ' ').trim())
        .find((p) => p.length > 12);
      description = (firstPara || 'Custom imported AI skill.').slice(0, 220);
    }

    // Infer category from keywords if custom
    if (category === 'custom') {
      const lower = `${name} ${description}`.toLowerCase();
      if (lower.includes('research') || lower.includes('study') || lower.includes('browse')) {
        category = 'research';
      } else if (lower.includes('edit') || lower.includes('proofread')) {
        category = 'editing';
      } else if (lower.includes('writ') || lower.includes('draft')) {
        category = 'writing';
      } else if (lower.includes('space') || lower.includes('workspace') || lower.includes('organiz')) {
        category = 'workspace';
      }
    }

    const skill = this.upsertSkill({
      name,
      description,
      category,
      triggers,
      instructions: body,
      enabled: true,
      sourceFile: fileName,
    });

    return { ok: true, imported: [skill] };
  }
}
