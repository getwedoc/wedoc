import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  getActiveWedocWorkspaceDir,
  getWedocAppSupportDir,
} from './wedoc-paths.util';

export interface SemanticIndexPageInput {
  id: string;
  slugId: string;
  title: string;
  spaceName?: string;
  spaceSlug?: string;
  textContent: string;
  updatedAt?: string;
}

export interface SemanticSearchHit {
  id: string;
  slugId: string;
  title: string;
  spaceName: string;
  spaceSlug: string;
  score: number;
  mode: 'ollama' | 'hybrid-local';
  excerpt: string;
}

interface StoredVectorEntry {
  id: string;
  slugId: string;
  title: string;
  spaceName: string;
  spaceSlug: string;
  hash: string;
  excerpt: string;
  ollamaModel?: string;
  ollamaVector?: number[];
  localVector: number[];
  updatedAt: string;
}

interface StoredSemanticIndex {
  version: number;
  workspaceId: string;
  ollamaModel?: string;
  updatedAt: string;
  entries: Record<string, StoredVectorEntry>;
}

const LOCAL_DIM = 256;
const EMBED_MODEL_PREFS = [
  'nomic-embed-text',
  'mxbai-embed-large',
  'all-minilm',
  'bge-m3',
  'snowflake-arctic-embed',
  'embeddinggemma',
];

@Injectable()
export class WedocSemanticSearchService {
  private memoryCache = new Map<string, StoredSemanticIndex>();
  private detectedEmbedModel = new Map<string, { model: string | null; checkedAt: number }>();

  private getIndexFilePath(workspaceId: string): string {
    const safeWs =
      String(workspaceId || 'default')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 48) || 'default';
    const activeWs = getActiveWedocWorkspaceDir();
    const baseDir = activeWs
      ? path.join(activeWs, '.wedoc-data')
      : path.join(getWedocAppSupportDir(), 'semantic');
    fs.mkdirSync(baseDir, { recursive: true });
    return path.join(baseDir, `semantic-index-${safeWs}.json`);
  }

  private loadIndex(workspaceId: string): StoredSemanticIndex {
    const cached = this.memoryCache.get(workspaceId);
    if (cached) return cached;
    const filePath = this.getIndexFilePath(workspaceId);
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && typeof parsed.entries === 'object') {
          this.memoryCache.set(workspaceId, parsed);
          return parsed;
        }
      }
    } catch {}
    const fresh: StoredSemanticIndex = {
      version: 1,
      workspaceId,
      updatedAt: new Date().toISOString(),
      entries: {},
    };
    this.memoryCache.set(workspaceId, fresh);
    return fresh;
  }

  private saveIndex(workspaceId: string, index: StoredSemanticIndex): void {
    index.updatedAt = new Date().toISOString();
    this.memoryCache.set(workspaceId, index);
    try {
      fs.writeFileSync(this.getIndexFilePath(workspaceId), JSON.stringify(index), 'utf8');
    } catch {}
  }

  /**
   * Zero-dependency local hashed feature embedding (word unigrams + bigrams + char trigrams)
   * normalized to unit length so cosine similarity works 100% offline with zero native deps.
   */
  private computeLocalVector(text: string): number[] {
    const vec = new Float32Array(LOCAL_DIM);
    const clean = String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return Array.from(vec);

    const hashFeature = (feat: string, weight: number) => {
      let h = 2166136261;
      for (let i = 0; i < feat.length; i++) {
        h ^= feat.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      const idx = (h >>> 0) % LOCAL_DIM;
      const sign = (h & 1) === 0 ? 1 : -1;
      vec[idx] += sign * weight;
    };

    const words = clean.split(' ').filter((w) => w.length >= 2).slice(0, 600);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      hashFeature(`w:${w}`, 2.0);
      // Stem-like prefix feature catches plurals & conjugations ("syncing" <-> "sync")
      if (w.length >= 5) {
        hashFeature(`p:${w.slice(0, 5)}`, 1.2);
      }
      if (i + 1 < words.length) {
        hashFeature(`b:${w}_${words[i + 1]}`, 1.4);
      }
      if (w.length >= 4 && w.length <= 16) {
        for (let k = 0; k <= w.length - 3; k++) {
          hashFeature(`g:${w.slice(k, k + 3)}`, 0.45);
        }
      }
    }

    let norm = 0;
    for (let i = 0; i < LOCAL_DIM; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm) || 1;
    const out: number[] = new Array(LOCAL_DIM);
    for (let i = 0; i < LOCAL_DIM; i++) {
      out[i] = Math.round((vec[i] / norm) * 10000) / 10000;
    }
    return out;
  }

  private cosine(a: number[], b: number[]): number {
    if (!a?.length || !b?.length || a.length !== b.length) return 0;
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      na += a[i] * a[i];
      nb += b[i] * b[i];
    }
    const denom = Math.sqrt(na) * Math.sqrt(nb);
    return denom > 0 ? dot / denom : 0;
  }

  private async detectOllamaEmbeddingModel(ollamaUrl?: string): Promise<string | null> {
    const base = String(ollamaUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    const cached = this.detectedEmbedModel.get(base);
    if (cached && Date.now() - cached.checkedAt < 5 * 60 * 1000) {
      return cached.model;
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const res = await fetch(`${base}/api/tags`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) {
        this.detectedEmbedModel.set(base, { model: null, checkedAt: Date.now() });
        return null;
      }
      const data = (await res.json()) as { models?: Array<{ name?: string }> };
      const names = (data?.models || []).map((m) => String(m?.name || '')).filter(Boolean);
      const matched =
        EMBED_MODEL_PREFS.map((pref) =>
          names.find((n) => n.toLowerCase().includes(pref)),
        ).find(Boolean) ||
        names.find((n) => n.toLowerCase().includes('embed')) ||
        null;
      this.detectedEmbedModel.set(base, { model: matched, checkedAt: Date.now() });
      return matched;
    } catch {
      this.detectedEmbedModel.set(base, { model: null, checkedAt: Date.now() });
      return null;
    }
  }

  private async fetchOllamaEmbedding(
    text: string,
    model: string,
    ollamaUrl?: string,
  ): Promise<number[] | null> {
    const base = String(ollamaUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    const clipped = String(text || '').slice(0, 3500);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(`${base}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt: clipped }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = (await res.json()) as { embedding?: number[] };
      if (Array.isArray(data?.embedding) && data.embedding.length > 16) {
        return data.embedding;
      }
    } catch {}
    return null;
  }

  async syncAndIndexWorkspace(
    workspaceId: string,
    pages: SemanticIndexPageInput[],
    ollamaUrl?: string,
    maxNewOllamaEmbeds = 25,
  ): Promise<{
    indexedCount: number;
    updatedCount: number;
    ollamaModel: string | null;
    mode: 'ollama' | 'hybrid-local';
  }> {
    const index = this.loadIndex(workspaceId);
    const ollamaModel = await this.detectOllamaEmbeddingModel(ollamaUrl);
    const seenIds = new Set<string>();
    let updatedCount = 0;
    let ollamaCalls = 0;

    for (const page of pages) {
      seenIds.add(page.id);
      const combined = `${page.title || ''}\n${page.title || ''}\n${page.spaceName || ''}\n${page.textContent || ''}`;
      const hash = crypto.createHash('sha1').update(combined).digest('hex');
      const existing = index.entries[page.id];
      const needsOllama =
        Boolean(ollamaModel) &&
        (!existing?.ollamaVector || existing.ollamaModel !== ollamaModel || existing.hash !== hash);

      if (existing && existing.hash === hash && !needsOllama) {
        continue;
      }

      const localVector =
        existing && existing.hash === hash && existing.localVector?.length === LOCAL_DIM
          ? existing.localVector
          : this.computeLocalVector(combined);

      let ollamaVector = existing?.ollamaModel === ollamaModel && existing?.hash === hash
        ? existing.ollamaVector
        : undefined;

      if (ollamaModel && needsOllama && ollamaCalls < maxNewOllamaEmbeds) {
        ollamaCalls += 1;
        const emb = await this.fetchOllamaEmbedding(combined, ollamaModel, ollamaUrl);
        if (emb) ollamaVector = emb;
      }

      index.entries[page.id] = {
        id: page.id,
        slugId: page.slugId,
        title: page.title || 'Untitled',
        spaceName: page.spaceName || '',
        spaceSlug: page.spaceSlug || '',
        hash,
        excerpt: String(page.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 320),
        ollamaModel: ollamaVector ? ollamaModel || undefined : undefined,
        ollamaVector,
        localVector,
        updatedAt: page.updatedAt || new Date().toISOString(),
      };
      updatedCount += 1;
    }

    // Remove deleted pages from index
    for (const id of Object.keys(index.entries)) {
      if (!seenIds.has(id)) {
        delete index.entries[id];
        updatedCount += 1;
      }
    }

    if (ollamaModel) index.ollamaModel = ollamaModel;
    if (updatedCount > 0) {
      this.saveIndex(workspaceId, index);
    }

    return {
      indexedCount: Object.keys(index.entries).length,
      updatedCount,
      ollamaModel,
      mode: ollamaModel ? 'ollama' : 'hybrid-local',
    };
  }

  async search(
    workspaceId: string,
    query: string,
    pages: SemanticIndexPageInput[],
    limit = 6,
    ollamaUrl?: string,
  ): Promise<{
    mode: 'ollama' | 'hybrid-local';
    ollamaModel: string | null;
    indexedCount: number;
    results: SemanticSearchHit[];
  }> {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) {
      return { mode: 'hybrid-local', ollamaModel: null, indexedCount: 0, results: [] };
    }

    const syncInfo = await this.syncAndIndexWorkspace(workspaceId, pages, ollamaUrl, 18);
    const index = this.loadIndex(workspaceId);
    const queryLocalVec = this.computeLocalVector(cleanQuery);
    const queryOllamaVec = syncInfo.ollamaModel
      ? await this.fetchOllamaEmbedding(cleanQuery, syncInfo.ollamaModel, ollamaUrl)
      : null;

    const queryTokens = cleanQuery
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const scored: SemanticSearchHit[] = [];
    for (const entry of Object.values(index.entries)) {
      const localSim = this.cosine(queryLocalVec, entry.localVector);
      const ollamaSim =
        queryOllamaVec && entry.ollamaVector && entry.ollamaVector.length === queryOllamaVec.length
          ? this.cosine(queryOllamaVec, entry.ollamaVector)
          : null;

      // Exact title/keyword boost
      const hayTitle = entry.title.toLowerCase();
      const hayBody = entry.excerpt.toLowerCase();
      let kwBoost = 0;
      for (const tok of queryTokens) {
        if (hayTitle.includes(tok)) kwBoost += 0.14;
        else if (hayBody.includes(tok)) kwBoost += 0.05;
      }
      kwBoost = Math.min(0.45, kwBoost);

      const score =
        ollamaSim !== null
          ? ollamaSim * 0.72 + localSim * 0.18 + kwBoost
          : localSim * 0.7 + kwBoost;

      if (score > 0.08) {
        scored.push({
          id: entry.id,
          slugId: entry.slugId,
          title: entry.title,
          spaceName: entry.spaceName,
          spaceSlug: entry.spaceSlug,
          score: Math.round(score * 1000) / 1000,
          mode: ollamaSim !== null ? 'ollama' : 'hybrid-local',
          excerpt: entry.excerpt,
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return {
      mode: queryOllamaVec ? 'ollama' : 'hybrid-local',
      ollamaModel: syncInfo.ollamaModel,
      indexedCount: syncInfo.indexedCount,
      results: scored.slice(0, Math.max(1, Math.min(20, limit))),
    };
  }
}
