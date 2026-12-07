import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  source: string;
}

export interface BrowsedPageResult {
  ok: boolean;
  url: string;
  finalUrl: string;
  title: string;
  description: string;
  content: string;
  excerpt: string;
  links: Array<{ text: string; url: string }>;
  fetchedAt: string;
  error?: string;
}

export interface ExtractedMediaResult {
  ok: boolean;
  url: string;
  title: string;
  images: Array<{ url: string; alt: string; sourceUrl: string }>;
  files: Array<{ url: string; label: string; kind: string; sourceUrl: string }>;
  error?: string;
}

export interface SavedWorkspaceMediaResult {
  ok: boolean;
  fileName?: string;
  localPath?: string;
  viewUrl?: string;
  sourceUrl?: string;
  sizeBytes?: number;
  contentType?: string;
  isImage?: boolean;
  isPdf?: boolean;
  error?: string;
}

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 WeDocResearch/2.6';

function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafeExternalUrl(rawUrl: string): URL | null {
  try {
    let normalized = String(rawUrl || '').trim();
    if (!normalized) return null;
    if (!/^https?:\/\//i.test(normalized)) {
      normalized = `https://${normalized}`;
    }
    const u = new URL(normalized);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    // Block cloud metadata & loopback SSRF targets
    if (
      host === '169.254.169.254' ||
      host === 'metadata.google.internal' ||
      host === '0.0.0.0'
    ) {
      return null;
    }
    return u;
  } catch {
    return null;
  }
}

@Injectable()
export class WedocWebResearchService {
  /**
   * Resolve the user's active local workspace Downloads directory (reads WeDoc Desktop runtime config).
   */
  resolveWorkspaceDownloadsDir(subfolder = ''): string {
    let baseDir = '';
    try {
      const cfgPath = path.join(
        os.homedir(),
        'Library',
        'Application Support',
        'WeDoc',
        'wedoc-runtime.json',
      );
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (parsed?.workspaceDir) {
          baseDir = path.join(parsed.workspaceDir, 'Downloads');
        }
      }
    } catch {}
    if (!baseDir) {
      baseDir = path.join(os.homedir(), 'Documents', 'WeDoc Workspaces', 'Downloads');
    }
    const cleanSub = String(subfolder || '')
      .replace(/[^a-zA-Z0-9 _-]/g, '')
      .trim();
    const target = cleanSub ? path.join(baseDir, cleanSub) : baseDir;
    fs.mkdirSync(target, { recursive: true });
    return target;
  }

  /**
   * Resolve a safe file path inside the workspace Downloads directory for /api/wedoc/media/:filename
   */
  resolveMediaFilePath(fileName: string): string | null {
    const safe = path.basename(String(fileName || ''));
    if (!safe || safe.includes('..')) return null;
    const roots = [
      this.resolveWorkspaceDownloadsDir('Screenshots'),
      this.resolveWorkspaceDownloadsDir(''),
    ];
    for (const dir of roots) {
      const candidate = path.join(dir, safe);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return null;
  }

  saveScreenshotDataUrl(
    dataUrlOrBase64: string,
    caption = 'web-screenshot',
    sourceUrl = '',
  ): SavedWorkspaceMediaResult {
    try {
      const raw = String(dataUrlOrBase64 || '').trim();
      const match = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      const mime = match ? match[1] : 'image/jpeg';
      const b64 = match ? match[2] : raw;
      const buf = Buffer.from(b64, 'base64');
      if (buf.length < 100) {
        return { ok: false, error: 'Screenshot image data was empty.' };
      }
      const ext = mime.includes('png') ? 'png' : 'jpg';
      const slug = String(caption || 'screenshot')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'screenshot';
      const fileName = `${slug}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.${ext}`;
      const dir = this.resolveWorkspaceDownloadsDir('Screenshots');
      const localPath = path.join(dir, fileName);
      fs.writeFileSync(localPath, buf);
      return {
        ok: true,
        fileName,
        localPath,
        viewUrl: `/api/wedoc/media/${encodeURIComponent(fileName)}`,
        sourceUrl,
        sizeBytes: buf.length,
        contentType: mime,
        isImage: true,
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed to save screenshot.' };
    }
  }

  async downloadFileToWorkspace(
    rawUrl: string,
    preferredName?: string,
    subfolder = '',
  ): Promise<SavedWorkspaceMediaResult> {
    const parsed = isSafeExternalUrl(rawUrl);
    if (!parsed) {
      return { ok: false, error: 'Invalid or unsupported URL.' };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const res = await fetch(parsed.toString(), {
        headers: { 'User-Agent': BROWSER_UA },
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        return { ok: false, error: `Remote server returned HTTP ${res.status}.` };
      }
      const contentType = (res.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
      const buf = Buffer.from(await res.arrayBuffer());

      const urlBase = path.basename(parsed.pathname || '') || 'downloaded-file';
      let rawName = String(preferredName || urlBase).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
      if (!rawName || rawName === '/' || rawName === '.') rawName = `file-${Date.now()}`;
      if (!path.extname(rawName)) {
        if (contentType.includes('pdf')) rawName += '.pdf';
        else if (contentType.includes('png')) rawName += '.png';
        else if (contentType.includes('jpeg') || contentType.includes('jpg')) rawName += '.jpg';
        else if (contentType.includes('webp')) rawName += '.webp';
        else if (contentType.includes('csv')) rawName += '.csv';
        else if (contentType.includes('json')) rawName += '.json';
        else if (contentType.includes('html')) rawName += '.html';
        else if (contentType.includes('mp4')) rawName += '.mp4';
      }

      const dir = this.resolveWorkspaceDownloadsDir(subfolder);
      let fileName = rawName.slice(0, 120);
      let localPath = path.join(dir, fileName);
      if (fs.existsSync(localPath)) {
        const ext = path.extname(fileName);
        const stem = path.basename(fileName, ext);
        fileName = `${stem}-${Date.now().toString().slice(-5)}${ext}`;
        localPath = path.join(dir, fileName);
      }

      fs.writeFileSync(localPath, buf);
      return {
        ok: true,
        fileName,
        localPath,
        viewUrl: `/api/wedoc/media/${encodeURIComponent(fileName)}`,
        sourceUrl: res.url || parsed.toString(),
        sizeBytes: buf.length,
        contentType,
        isImage: contentType.startsWith('image/'),
        isPdf: contentType.includes('pdf') || fileName.toLowerCase().endsWith('.pdf'),
      };
    } catch (err: any) {
      clearTimeout(timer);
      return { ok: false, error: err?.message || 'Could not download file.' };
    }
  }

  async extractPageMedia(rawUrl: string): Promise<ExtractedMediaResult> {
    const parsed = isSafeExternalUrl(rawUrl);
    if (!parsed) {
      return { ok: false, url: rawUrl, title: '', images: [], files: [], error: 'Invalid URL.' };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(parsed.toString(), {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,*/*' },
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timer);
      const finalUrl = res.url || parsed.toString();
      if (!res.ok) {
        return { ok: false, url: finalUrl, title: '', images: [], files: [], error: `HTTP ${res.status}` };
      }
      const html = (await res.text()).slice(0, 650_000);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleMatch ? stripTags(titleMatch[1]) : parsed.hostname;

      const images: Array<{ url: string; alt: string; sourceUrl: string }> = [];
      const seenImg = new Set<string>();
      const pushImg = (src: string, alt: string) => {
        try {
          const abs = new URL(decodeHtmlEntities(src), finalUrl).toString();
          if (!/^https?:\/\//i.test(abs) || seenImg.has(abs)) return;
          if (/spacer|pixel|tracking|favicon|1x1|blank\.gif|\.svg$/i.test(abs)) return;
          seenImg.add(abs);
          images.push({ url: abs, alt: (alt || title).slice(0, 120), sourceUrl: finalUrl });
        } catch {}
      };

      // og:image / twitter:image first (usually highest quality hero visual)
      const ogImg = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i);
      if (ogImg) pushImg(ogImg[1], title);

      const imgRe = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
      let im: RegExpExecArray | null;
      while ((im = imgRe.exec(html)) !== null && images.length < 12) {
        const tag = im[0];
        const altM = tag.match(/alt=["']([^"']*)["']/i);
        pushImg(im[1], altM ? decodeHtmlEntities(altM[1]).trim() : title);
      }

      const files: Array<{ url: string; label: string; kind: string; sourceUrl: string }> = [];
      const seenFile = new Set<string>();
      const fileRe = /<a[^>]+href=["']([^"'#]+\.(?:pdf|csv|xlsx|docx|pptx|zip|mp4|webm|mp3|wav|png|jpg|jpeg|webp)(?:\?[^"']*)?)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let fm: RegExpExecArray | null;
      while ((fm = fileRe.exec(html)) !== null && files.length < 12) {
        try {
          const abs = new URL(decodeHtmlEntities(fm[1]), finalUrl).toString();
          if (seenFile.has(abs)) continue;
          seenFile.add(abs);
          const ext = path.extname(new URL(abs).pathname).replace('.', '').toLowerCase();
          files.push({
            url: abs,
            label: stripTags(fm[2]) || path.basename(new URL(abs).pathname),
            kind: ext || 'file',
            sourceUrl: finalUrl,
          });
        } catch {}
      }

      return { ok: true, url: finalUrl, title, images, files };
    } catch (err: any) {
      clearTimeout(timer);
      return { ok: false, url: rawUrl, title: '', images: [], files: [], error: err?.message || 'Failed to inspect page media.' };
    }
  }

  async webSearch(
    query: string,
    maxResults = 6,
  ): Promise<{ ok: boolean; query: string; results: WebSearchResultItem[]; error?: string }> {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) {
      return { ok: false, query: '', results: [], error: 'Search query is empty.' };
    }

    const limit = Math.max(1, Math.min(10, Number(maxResults) || 6));
    const results: WebSearchResultItem[] = [];
    const seenUrls = new Set<string>();

    const pushResult = (item: WebSearchResultItem) => {
      if (!item.url || seenUrls.has(item.url)) return;
      seenUrls.add(item.url);
      results.push(item);
    };

    // 1. DuckDuckGo HTML search (only when HTTP 200 with real results)
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`;
      const res = await fetch(ddgUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.status === 200) {
        const html = await res.text();
        const blocks = html.split(/class="result\s+results_links/i).slice(1);
        for (const block of blocks) {
          if (results.length >= limit) break;
          const linkMatch = block.match(
            /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i,
          );
          if (!linkMatch) continue;
          let href = decodeHtmlEntities(linkMatch[1]);
          if (href.startsWith('//')) href = `https:${href}`;
          try {
            const parsed = new URL(href, 'https://duckduckgo.com');
            const uddg = parsed.searchParams.get('uddg');
            if (uddg) href = uddg;
          } catch {}

          const title = stripTags(linkMatch[2]);
          const snipMatch = block.match(
            /class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/i,
          );
          const snippet = snipMatch ? stripTags(snipMatch[1]) : '';
          if (title && /^https?:\/\//i.test(href)) {
            pushResult({
              title,
              url: href,
              snippet,
              source: 'web',
            });
          }
        }
      }
    } catch {
      // Fall through to official open search APIs
    }

    // 2. Wikipedia Full-Text Search API (official, reliable for science, medicine, tech, history)
    if (results.length < limit) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&srlimit=${Math.min(5, limit)}`;
        const res = await fetch(wikiUrl, {
          headers: { 'User-Agent': 'WeDocResearch/2.6 (https://getwedoc.github.io)' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as {
            query?: { search?: Array<{ title: string; snippet?: string }> };
          };
          for (const item of data?.query?.search || []) {
            if (results.length >= limit) break;
            if (!item.title) continue;
            const slug = encodeURIComponent(item.title.replace(/ /g, '_'));
            pushResult({
              title: item.title,
              url: `https://en.wikipedia.org/wiki/${slug}`,
              snippet: stripTags(item.snippet || `Wikipedia article on ${item.title}`),
              source: 'wikipedia',
            });
          }
        }
      } catch {}
    }

    // 3. OpenAlex Academic Works API (peer-reviewed research papers & open-access links)
    if (results.length < limit) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const oaUrl = `https://api.openalex.org/works?search=${encodeURIComponent(cleanQuery)}&per-page=3&select=title,doi,publication_year,primary_location`;
        const res = await fetch(oaUrl, {
          headers: { 'User-Agent': 'WeDocResearch/2.6 (mailto:research@getwedoc.org)' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as {
            results?: Array<{
              title?: string;
              doi?: string;
              publication_year?: number;
              primary_location?: { landing_page_url?: string };
            }>;
          };
          for (const w of data?.results || []) {
            if (results.length >= limit) break;
            const url = w.primary_location?.landing_page_url || w.doi;
            if (w.title && url && /^https?:\/\//i.test(url)) {
              pushResult({
                title: w.title,
                url,
                snippet: `Academic publication (${w.publication_year || 'n.d.'})`,
                source: 'academic',
              });
            }
          }
        }
      } catch {}
    }

    // 4. Hacker News Algolia Search API (live engineering, AI & web articles)
    if (results.length < limit) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const hnUrl = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(cleanQuery)}&tags=story&hitsPerPage=3`;
        const res = await fetch(hnUrl, {
          headers: { 'User-Agent': 'WeDocResearch/2.6' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as {
            hits?: Array<{ title?: string; url?: string; points?: number }>;
          };
          for (const hit of data?.hits || []) {
            if (results.length >= limit) break;
            if (hit.title && hit.url && /^https?:\/\//i.test(hit.url)) {
              pushResult({
                title: hit.title,
                url: hit.url,
                snippet: `Web article (${hit.points || 0} community points)`,
                source: 'web',
              });
            }
          }
        }
      } catch {}
    }

    return {
      ok: results.length > 0,
      query: cleanQuery,
      results,
      error:
        results.length === 0
          ? 'No web search results reachable. Check internet connection or browse a direct URL.'
          : undefined,
    };
  }

  async browseUrl(rawUrl: string): Promise<BrowsedPageResult> {
    const parsed = isSafeExternalUrl(rawUrl);
    if (!parsed) {
      return {
        ok: false,
        url: rawUrl,
        finalUrl: rawUrl,
        title: '',
        description: '',
        content: '',
        excerpt: '',
        links: [],
        fetchedAt: new Date().toISOString(),
        error: 'Invalid or unsupported URL. Please provide an http:// or https:// URL.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const res = await fetch(parsed.toString(), {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timer);

      const finalUrl = res.url || parsed.toString();
      if (!res.ok) {
        return {
          ok: false,
          url: parsed.toString(),
          finalUrl,
          title: '',
          description: '',
          content: '',
          excerpt: '',
          links: [],
          fetchedAt: new Date().toISOString(),
          error: `Website returned HTTP ${res.status}.`,
        };
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawText = (await res.text()).slice(0, 650_000);

      if (contentType.includes('application/json') || contentType.includes('text/plain')) {
        const clean = rawText.trim().slice(0, 12_000);
        return {
          ok: true,
          url: parsed.toString(),
          finalUrl,
          title: parsed.hostname,
          description: '',
          content: clean,
          excerpt: clean.slice(0, 420),
          links: [],
          fetchedAt: new Date().toISOString(),
        };
      }

      // Extract title & meta description
      const titleMatch = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleMatch ? stripTags(titleMatch[1]) : parsed.hostname;
      const descMatch =
        rawText.match(
          /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i,
        ) ||
        rawText.match(
          /<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["'][^>]*>/i,
        );
      const description = descMatch ? decodeHtmlEntities(descMatch[1]).trim() : '';

      // Extract top readable links before stripping tags
      const links: Array<{ text: string; url: string }> = [];
      const seenHref = new Set<string>();
      const linkRegex = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let lm: RegExpExecArray | null;
      while ((lm = linkRegex.exec(rawText)) !== null && links.length < 18) {
        try {
          const abs = new URL(decodeHtmlEntities(lm[1]), finalUrl).toString();
          const txt = stripTags(lm[2]);
          if (
            /^https?:\/\//i.test(abs) &&
            txt.length >= 4 &&
            txt.length <= 120 &&
            !seenHref.has(abs)
          ) {
            seenHref.add(abs);
            links.push({ text: txt, url: abs });
          }
        } catch {}
      }

      // Focus on <main> or <article> when present, otherwise <body>
      const mainMatch =
        rawText.match(/<article[^>]*>([\s\S]*?)<\/article>/i) ||
        rawText.match(/<main[^>]*>([\s\S]*?)<\/main>/i) ||
        rawText.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
      let bodyHtml = mainMatch ? mainMatch[1] : rawText;

      // Strip noisy non-content elements
      bodyHtml = bodyHtml
        .replace(/<script[\s\S]*?<\/script>/gi, '\n')
        .replace(/<style[\s\S]*?<\/style>/gi, '\n')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, '\n')
        .replace(/<svg[\s\S]*?<\/svg>/gi, '\n')
        .replace(/<nav[\s\S]*?<\/nav>/gi, '\n')
        .replace(/<footer[\s\S]*?<\/footer>/gi, '\n')
        .replace(/<aside[\s\S]*?<\/aside>/gi, '\n')
        .replace(/<!--[\s\S]*?-->/g, '');

      // Preserve semantic Markdown structure for headings, paragraphs, list items
      const structured = bodyHtml
        .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
        .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
        .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
        .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
        .replace(/<(?:p|div|section|br|tr)[^>]*>/gi, '\n')
        .replace(/<[^>]+>/g, ' ');

      const lines = decodeHtmlEntities(structured)
        .split(/\r?\n/)
        .map((line) => line.replace(/[ \t]+/g, ' ').trim())
        .filter((line) => line.length > 0);

      const content = lines.join('\n').slice(0, 12_000);
      const excerpt = (description || content).slice(0, 460);

      return {
        ok: true,
        url: parsed.toString(),
        finalUrl,
        title,
        description,
        content,
        excerpt,
        links,
        fetchedAt: new Date().toISOString(),
      };
    } catch (err: any) {
      clearTimeout(timer);
      return {
        ok: false,
        url: parsed.toString(),
        finalUrl: parsed.toString(),
        title: '',
        description: '',
        content: '',
        excerpt: '',
        links: [],
        fetchedAt: new Date().toISOString(),
        error:
          err?.name === 'AbortError'
            ? 'Request timed out after 12 seconds.'
            : err?.message || 'Could not fetch webpage.',
      };
    }
  }
}
