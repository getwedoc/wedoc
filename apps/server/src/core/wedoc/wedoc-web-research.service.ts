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
    // Block cloud metadata & loopback/private SSRF targets
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '169.254.169.254' ||
      host === 'metadata.google.internal' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local')
    ) {
      return null;
    }
    return u;
  } catch {
    return null;
  }
}

interface CachedProxyImage {
  buffer: Buffer;
  contentType: string;
  cachedAt: number;
}

@Injectable()
export class WedocWebResearchService {
  private readonly imageProxyCache = new Map<string, CachedProxyImage>();

  /**
   * Server-side image proxy for external URLs in WeDoc pages & AI Chat.
   * Defeats hotlink/Referer blocks (localhost -> 403) and automatically resolves
   * Wikimedia File pages or webpage hero images (og:image / twitter:image) into real image bytes.
   */
  async fetchProxiedImage(
    rawUrl: string,
  ): Promise<{ ok: boolean; buffer?: Buffer; contentType?: string; error?: string }> {
    const parsed = isSafeExternalUrl(rawUrl);
    if (!parsed) {
      return { ok: false, error: 'Invalid or blocked image URL.' };
    }
    const cacheKey = parsed.toString();
    const cached = this.imageProxyCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < 10 * 60 * 1000) {
      return { ok: true, buffer: cached.buffer, contentType: cached.contentType };
    }

    const fetchImageBytes = async (
      targetUrl: URL,
      customReferer?: string,
      depth = 0,
    ): Promise<{ ok: boolean; buffer?: Buffer; contentType?: string; error?: string }> => {
      if (depth > 2) return { ok: false, error: 'Too many image resolution hops.' };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      try {
        const res = await fetch(targetUrl.toString(), {
          headers: {
            'User-Agent': BROWSER_UA,
            Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: customReferer || `${targetUrl.origin}/`,
          },
          redirect: 'follow',
          signal: controller.signal,
        });
        clearTimeout(timer);

        // Retry once without Referer if origin-referer got rejected (some CDNs prefer no Referer)
        if ((res.status === 403 || res.status === 401) && customReferer !== '') {
          return fetchImageBytes(targetUrl, '', depth + 1);
        }
        if (!res.ok) {
          return { ok: false, error: `Remote server returned HTTP ${res.status}.` };
        }

        const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        const finalUrl = res.url || targetUrl.toString();

        // If the URL points to an HTML page (e.g. Wikipedia File: page or article URL), resolve its main image!
        if (ct.includes('text/html') || ct.includes('application/xhtml')) {
          const html = (await res.text()).slice(0, 400_000);
          const candidates: string[] = [];
          const patterns = [
            /<meta[^>]+(?:property|name)=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i,
            /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:image(?::secure_url)?["']/i,
            /<meta[^>]+(?:property|name)=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i,
            /<div[^>]+class=["'][^"']*fullImageLink[^"']*["'][^>]*>[\s\S]*?<a[^>]+href=["']([^"']+)["']/i,
            /<a[^>]+class=["']internal["'][^>]+href=["']([^"']+\.(?:jpe?g|png|webp|gif))["']/i,
            /<img[^>]+src=["']([^"']+\.(?:jpe?g|png|webp|gif)(?:\?[^"']*)?)["']/i,
          ];
          for (const re of patterns) {
            const m = html.match(re);
            if (m?.[1]) candidates.push(decodeHtmlEntities(m[1]));
          }
          for (const cand of candidates) {
            try {
              const abs = new URL(cand, finalUrl);
              const safeAbs = isSafeExternalUrl(abs.toString());
              if (!safeAbs || safeAbs.toString() === targetUrl.toString()) continue;
              const resolved = await fetchImageBytes(safeAbs, `${targetUrl.origin}/`, depth + 1);
              if (resolved.ok) return resolved;
            } catch {}
          }
          return { ok: false, error: 'URL returned an HTML page without a resolvable image.' };
        }

        const arr = await res.arrayBuffer();
        const buf = Buffer.from(arr);
        if (buf.length === 0) {
          return { ok: false, error: 'Image response was empty.' };
        }
        // Cap proxied image size at 25 MB to protect memory
        if (buf.length > 25 * 1024 * 1024) {
          return { ok: false, error: 'Image exceeds 25 MB proxy limit.' };
        }

        // Infer image content-type from magic bytes if server sent application/octet-stream
        let finalCt = ct;
        if (!finalCt.startsWith('image/')) {
          if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) finalCt = 'image/jpeg';
          else if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)
            finalCt = 'image/png';
          else if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP')
            finalCt = 'image/webp';
          else if (buf.subarray(0, 3).toString('ascii') === 'GIF') finalCt = 'image/gif';
          else if (buf.subarray(0, 200).toString('utf8').includes('<svg')) finalCt = 'image/svg+xml';
          else {
            return { ok: false, error: `Unsupported media type (${ct || 'unknown'}).` };
          }
        }

        return { ok: true, buffer: buf, contentType: finalCt };
      } catch (err: any) {
        clearTimeout(timer);
        return { ok: false, error: err?.message || 'Failed to fetch image.' };
      }
    };

    const result = await fetchImageBytes(parsed);
    if (result.ok && result.buffer && result.contentType) {
      // Maintain bounded LRU cache (max 60 images)
      if (this.imageProxyCache.size >= 60) {
        const oldestKey = this.imageProxyCache.keys().next().value;
        if (oldestKey) this.imageProxyCache.delete(oldestKey);
      }
      this.imageProxyCache.set(cacheKey, {
        buffer: result.buffer,
        contentType: result.contentType,
        cachedAt: Date.now(),
      });
    }
    return result;
  }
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

  /**
   * Search Wikimedia Commons & Openverse for verified, direct, downloadable image URLs
   * (scientific diagrams, schematics, medical devices, photos) with zero Cloudflare walls.
   */
  async findImages(
    query: string,
    limit = 6,
  ): Promise<{
    ok: boolean;
    query: string;
    images: Array<{ url: string; alt: string; sourceUrl: string; source: string }>;
  }> {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) return { ok: false, query: '', images: [] };
    const cap = Math.max(1, Math.min(10, Number(limit) || 6));
    const images: Array<{ url: string; alt: string; sourceUrl: string; source: string }> = [];
    const seen = new Set<string>();

    const pushImg = (url: string, alt: string, sourceUrl: string, source: string) => {
      const u = String(url || '').trim();
      if (!/^https?:\/\//i.test(u) || seen.has(u)) return;
      seen.add(u);
      images.push({
        url: u,
        alt: String(alt || cleanQuery).slice(0, 120),
        sourceUrl: sourceUrl || u,
        source,
      });
    };

    // 1. Wikimedia Commons ImageInfo API (direct valid high-res scientific diagrams & photos)
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(cleanQuery)}&gsrlimit=${cap}&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=960&format=json`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'WeDoc/2.6 (https://getwedoc.github.io)' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as {
          query?: {
            pages?: Record<
              string,
              {
                title?: string;
                imageinfo?: Array<{
                  url?: string;
                  thumburl?: string;
                  descriptionurl?: string;
                  mime?: string;
                }>;
              }
            >;
          };
        };
        for (const p of Object.values(data?.query?.pages || {})) {
          if (images.length >= cap) break;
          const info = p.imageinfo?.[0];
          const mime = String(info?.mime || '').toLowerCase();
          if (!mime.startsWith('image/') || mime.includes('tiff') || mime.includes('djvu')) continue;
          const imgUrl = info?.thumburl || info?.url || '';
          const descUrl = info?.descriptionurl || imgUrl;
          const cleanTitle = String(p.title || '')
            .replace(/^File:/i, '')
            .replace(/\.[a-z0-9]{2,5}$/i, '');
          pushImg(imgUrl, cleanTitle, descUrl, 'wikimedia-commons');
        }
      }
    } catch {}

    // 2. Openverse Creative Commons API
    if (images.length < cap) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const res = await fetch(
          `https://api.openverse.org/v1/images/?q=${encodeURIComponent(cleanQuery)}&page_size=${cap}`,
          {
            headers: { 'User-Agent': 'WeDoc/2.6 (https://getwedoc.github.io)' },
            signal: controller.signal,
          },
        );
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as {
            results?: Array<{ url?: string; title?: string; foreign_landing_url?: string }>;
          };
          for (const item of data?.results || []) {
            if (images.length >= cap) break;
            if (item.url) {
              pushImg(
                item.url,
                item.title || cleanQuery,
                item.foreign_landing_url || item.url,
                'openverse',
              );
            }
          }
        }
      } catch {}
    }

    return { ok: images.length > 0, query: cleanQuery, images };
  }

  /**
   * Automatically verify and localize external `![alt](https://...)` images before writing Markdown
   * to a WeDoc page. Downloads verified images locally into `/api/wedoc/media/...` so they never break
   * on hotlink/Cloudflare rules; if a webpage URL (like ResearchGate) cannot be fetched as an image,
   * searches Wikimedia Commons/Openverse for a verified figure or falls back cleanly to a clickable link.
   */
  async materializeMarkdownImages(markdown: string): Promise<string> {
    const src = String(markdown || '');
    if (!src.includes('![')) return src;

    const matches: Array<{ full: string; alt: string; url: string }> = [];
    const imgRe = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = imgRe.exec(src)) !== null && matches.length < 10) {
      matches.push({ full: m[0], alt: m[1] || '', url: m[2] });
    }
    if (matches.length === 0) return src;

    let result = src;
    const saveBufferAsMedia = (buf: Buffer, contentType: string, label: string): string => {
      const extMap: Record<string, string> = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/webp': 'webp',
        'image/gif': 'gif',
        'image/svg+xml': 'svg',
      };
      const ext = extMap[contentType.toLowerCase()] || 'jpg';
      const slug =
        String(label || 'figure')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 42) || 'figure';
      const fileName = `${slug}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.${ext}`;
      const dir = this.resolveWorkspaceDownloadsDir('');
      fs.writeFileSync(path.join(dir, fileName), buf);
      return `/api/wedoc/media/${encodeURIComponent(fileName)}`;
    };

    for (const item of matches) {
      let replacement = '';
      const fetched = await this.fetchProxiedImage(item.url);
      if (fetched.ok && fetched.buffer && fetched.contentType) {
        const localViewUrl = saveBufferAsMedia(fetched.buffer, fetched.contentType, item.alt);
        replacement = `![${item.alt}](${localViewUrl})`;
      } else {
        // Blocked webpage/figure URL (e.g. ResearchGate 403) — try resolving a real open diagram matching alt
        let resolvedFallback = false;
        const cleanAlt = item.alt.replace(/[^a-zA-Z0-9\s-]/g, ' ').trim();
        if (cleanAlt.length >= 4) {
          const found = await this.findImages(cleanAlt, 2);
          for (const cand of found.images) {
            const f2 = await this.fetchProxiedImage(cand.url);
            if (f2.ok && f2.buffer && f2.contentType) {
              const localViewUrl = saveBufferAsMedia(f2.buffer, f2.contentType, item.alt);
              replacement = `![${item.alt}](${localViewUrl})\n*Original figure reference: [${item.url}](${item.url})*`;
              resolvedFallback = true;
              break;
            }
          }
        }
        if (!resolvedFallback) {
          // Never leave a broken <img> icon in a WeDoc page — degrade cleanly to a clickable link!
          replacement = `[View Figure: ${item.alt || item.url}](${item.url})`;
        }
      }
      result = result.replace(item.full, replacement);
    }

    return result;
  }

  async webSearch(
    query: string,
    maxResults = 8,
  ): Promise<{ ok: boolean; query: string; results: WebSearchResultItem[]; error?: string }> {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) {
      return { ok: false, query: '', results: [], error: 'Search query is empty.' };
    }

    const limit = Math.max(1, Math.min(12, Number(maxResults) || 8));
    const results: WebSearchResultItem[] = [];
    const seenUrls = new Set<string>();

    const pushResult = (item: WebSearchResultItem) => {
      if (!item.url || seenUrls.has(item.url)) return;
      if (item.url.includes('accounts.google.com') || item.url.toLowerCase().includes('researchgate.net/figure')) return;
      seenUrls.add(item.url);
      results.push(item);
    };

    // 1. DuckDuckGo HTML search (open web, non-Wikipedia, HTTP 200 only)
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
        let ddgCount = 0;
        for (const block of blocks) {
          if (ddgCount >= 4 || results.length >= limit) break;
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
          if (href.toLowerCase().includes('wikipedia.org')) continue;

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
            ddgCount += 1;
          }
        }
      }
    } catch {}

    // 2. Europe PMC Open-Access Biomedical & Scientific Articles (peer-reviewed full text)
    if (results.length < limit) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const epmcUrl = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(cleanQuery)}&format=json&pageSize=4&resultType=core`;
        const res = await fetch(epmcUrl, {
          headers: { 'User-Agent': 'WeDocResearch/2.6 (https://getwedoc.github.io)' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as {
            resultList?: {
              result?: Array<{
                title?: string;
                pmcid?: string;
                pmid?: string;
                doi?: string;
                pubYear?: string;
                journalInfo?: { journal?: { title?: string } };
                abstractText?: string;
              }>;
            };
          };
          let added = 0;
          for (const item of data?.resultList?.result || []) {
            if (added >= 3 || results.length >= limit) break;
            const url = item.pmcid
              ? `https://europepmc.org/article/PMC/${item.pmcid}`
              : item.pmid
                ? `https://pubmed.ncbi.nlm.nih.gov/${item.pmid}/`
                : item.doi
                  ? `https://doi.org/${item.doi}`
                  : '';
            if (item.title && url) {
              const journal = item.journalInfo?.journal?.title || '';
              const abs = stripTags(item.abstractText || '').slice(0, 190);
              pushResult({
                title: item.title,
                url,
                snippet: `${journal ? `${journal} (${item.pubYear || ''}). ` : ''}${abs}`.trim(),
                source: 'europepmc',
              });
              added += 1;
            }
          }
        }
      } catch {}
    }

    // 3. OpenAlex Academic & Institutional Works API (peer-reviewed journals across all domains)
    if (results.length < limit) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const oaUrl = `https://api.openalex.org/works?search=${encodeURIComponent(cleanQuery)}&per-page=4&select=title,doi,publication_year,primary_location`;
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
          let added = 0;
          for (const w of data?.results || []) {
            if (added >= 3 || results.length >= limit) break;
            const url = w.primary_location?.landing_page_url || w.doi;
            if (w.title && url && /^https?:\/\//i.test(url)) {
              pushResult({
                title: w.title,
                url,
                snippet: `Peer-reviewed publication (${w.publication_year || 'n.d.'})`,
                source: 'openalex',
              });
              added += 1;
            }
          }
        }
      } catch {}
    }

    // 4. ClinicalTrials.gov Official NIH API v2
    if (results.length < limit) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const ctUrl = `https://clinicaltrials.gov/api/v2/studies?query.term=${encodeURIComponent(cleanQuery)}&pageSize=2`;
        const res = await fetch(ctUrl, {
          headers: { 'User-Agent': 'WeDocResearch/2.6' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as {
            studies?: Array<{
              protocolSection?: {
                identificationModule?: { nctId?: string; briefTitle?: string; officialTitle?: string };
                statusModule?: { overallStatus?: string };
              };
            }>;
          };
          for (const s of data?.studies || []) {
            if (results.length >= limit) break;
            const idm = s.protocolSection?.identificationModule;
            const status = s.protocolSection?.statusModule?.overallStatus || '';
            if (idm?.nctId && (idm.briefTitle || idm.officialTitle)) {
              pushResult({
                title: `${idm.briefTitle || idm.officialTitle} (${idm.nctId})`,
                url: `https://clinicaltrials.gov/study/${idm.nctId}`,
                snippet: `NIH ClinicalTrials.gov — Status: ${status}`,
                source: 'clinicaltrials',
              });
            }
          }
        }
      } catch {}
    }

    // 5. Hacker News Algolia Search API (live engineering, tech, AI & web articles)
    if (results.length < limit) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const hnUrl = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(cleanQuery)}&tags=story&hitsPerPage=4`;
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
            if (
              hit.title &&
              hit.url &&
              /^https?:\/\//i.test(hit.url) &&
              !hit.url.toLowerCase().includes('wikipedia.org')
            ) {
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

    // 6. CrossRef Works API (diverse publisher DOIs)
    if (results.length < limit) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const crUrl = `https://api.crossref.org/works?query=${encodeURIComponent(cleanQuery)}&rows=3`;
        const res = await fetch(crUrl, {
          headers: { 'User-Agent': 'WeDocResearch/2.6 (mailto:research@getwedoc.org)' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as {
            message?: { items?: Array<{ title?: string[]; URL?: string; DOI?: string; publisher?: string }> };
          };
          for (const item of data?.message?.items || []) {
            if (results.length >= limit) break;
            const title = item.title?.[0];
            const url = item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : '');
            if (title && url) {
              pushResult({
                title,
                url,
                snippet: `Published by ${item.publisher || 'Journal'}`,
                source: 'crossref',
              });
            }
          }
        }
      } catch {}
    }

    // 7. Wikipedia (STRICTLY capped to 1 trailing reference link, and skipped if we already have >= 4 authoritative sources)
    if (results.length < 4) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&srlimit=1`;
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
              snippet: stripTags(item.snippet || `Wikipedia background reference on ${item.title}`),
              source: 'wikipedia',
            });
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
