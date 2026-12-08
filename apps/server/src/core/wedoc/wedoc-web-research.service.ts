import { Injectable } from '@nestjs/common';
import { execFileSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getActiveWedocWorkspaceDir } from './wedoc-paths.util';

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
  width?: number;
  height?: number;
  contentType?: string;
  isImage?: boolean;
  isPdf?: boolean;
  modelSupportsImageGeneration?: boolean;
  error?: string;
}

export interface CropRegionPct {
  xPct?: number;
  yPct?: number;
  widthPct?: number;
  heightPct?: number;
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
    const activeWorkspace = getActiveWedocWorkspaceDir();
    const baseDir = activeWorkspace
      ? path.join(activeWorkspace, 'Downloads')
      : path.join(os.homedir(), 'Documents', 'WeDoc Workspaces', 'Downloads');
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
    let decoded = String(fileName || '');
    try {
      decoded = decodeURIComponent(decoded);
    } catch {}
    const safe = path.basename(decoded);
    if (!safe || safe.includes('..')) return null;
    const roots = [
      this.resolveWorkspaceDownloadsDir('Screenshots'),
      this.resolveWorkspaceDownloadsDir('Generated'),
      this.resolveWorkspaceDownloadsDir('Cropped'),
      this.resolveWorkspaceDownloadsDir('Uploads'),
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

  private readImageDimensionsFromHeader(
    filePath: string,
  ): { width: number; height: number } | null {
    try {
      const fd = fs.openSync(filePath, 'r');
      const buf = Buffer.alloc(65536);
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      if (bytesRead < 24) return null;

      // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width@16, height@20 (BE uint32)
      if (
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47
      ) {
        const width = buf.readUInt32BE(16);
        const height = buf.readUInt32BE(20);
        if (width > 0 && height > 0) return { width, height };
      }

      // GIF: GIF87a / GIF89a, width@6, height@8 (LE uint16)
      if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
        const width = buf.readUInt16LE(6);
        const height = buf.readUInt16LE(8);
        if (width > 0 && height > 0) return { width, height };
      }

      // WebP: RIFF....WEBP
      if (
        buf.toString('ascii', 0, 4) === 'RIFF' &&
        buf.toString('ascii', 8, 12) === 'WEBP'
      ) {
        const chunk = buf.toString('ascii', 12, 16);
        if (chunk === 'VP8X' && bytesRead >= 30) {
          const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
          const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
          if (width > 0 && height > 0) return { width, height };
        } else if (chunk === 'VP8 ' && bytesRead >= 30) {
          const width = buf.readUInt16LE(26) & 0x3fff;
          const height = buf.readUInt16LE(28) & 0x3fff;
          if (width > 0 && height > 0) return { width, height };
        } else if (chunk === 'VP8L' && bytesRead >= 25) {
          const b0 = buf[21];
          const b1 = buf[22];
          const b2 = buf[23];
          const b3 = buf[24];
          const width = 1 + (((b1 & 0x3f) << 8) | b0);
          const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
          if (width > 0 && height > 0) return { width, height };
        }
      }

      // JPEG: FF D8 ... SOF0..SOF3 marker
      if (buf[0] === 0xff && buf[1] === 0xd8) {
        let offset = 2;
        while (offset + 9 < bytesRead) {
          if (buf[offset] !== 0xff) {
            offset += 1;
            continue;
          }
          const marker = buf[offset + 1];
          if (marker === 0xd9 || marker === 0xda) break;
          if (
            marker === 0xc0 ||
            marker === 0xc1 ||
            marker === 0xc2 ||
            marker === 0xc3
          ) {
            const height = buf.readUInt16BE(offset + 5);
            const width = buf.readUInt16BE(offset + 7);
            if (width > 0 && height > 0) return { width, height };
            break;
          }
          const segLen = buf.readUInt16BE(offset + 2);
          if (segLen < 2) break;
          offset += 2 + segLen;
        }
      }
    } catch {}
    return null;
  }

  getImageDimensions(filePath: string): { width: number; height: number } | null {
    const fast = this.readImageDimensionsFromHeader(filePath);
    if (fast) return fast;
    try {
      if (process.platform === 'darwin' && fs.existsSync('/usr/bin/sips')) {
        const out = execFileSync('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath], {
          encoding: 'utf8',
          timeout: 6000,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const w = Number(out.match(/pixelWidth:\s*(\d+)/i)?.[1] || 0);
        const h = Number(out.match(/pixelHeight:\s*(\d+)/i)?.[1] || 0);
        if (w > 0 && h > 0) return { width: w, height: h };
      }
    } catch {}
    return null;
  }

  saveBufferAsMedia(
    buf: Buffer,
    contentType: string,
    label = 'image',
    subfolder = '',
    sourceUrl = '',
  ): SavedWorkspaceMediaResult {
    try {
      if (!buf || buf.length < 40) {
        return { ok: false, error: 'Image data was empty.' };
      }
      const extMap: Record<string, string> = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/webp': 'webp',
        'image/gif': 'gif',
        'image/svg+xml': 'svg',
        'image/avif': 'avif',
      };
      const cleanCt = String(contentType || 'image/png').split(';')[0].trim().toLowerCase();
      const ext = extMap[cleanCt] || 'png';
      const slug =
        String(label || 'image')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 42) || 'image';
      const fileName = `${slug}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.${ext}`;
      const dir = this.resolveWorkspaceDownloadsDir(subfolder);
      const localPath = path.join(dir, fileName);
      fs.writeFileSync(localPath, buf);
      const dims = ext !== 'svg' ? this.getImageDimensions(localPath) : null;
      return {
        ok: true,
        fileName,
        localPath,
        viewUrl: `/api/wedoc/media/${encodeURIComponent(fileName)}`,
        sourceUrl,
        sizeBytes: buf.length,
        width: dims?.width,
        height: dims?.height,
        contentType: cleanCt,
        isImage: true,
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed to save media.' };
    }
  }

  saveScreenshotDataUrl(
    dataUrlOrBase64: string,
    caption = 'web-screenshot',
    sourceUrl = '',
    subfolder = 'Screenshots',
  ): SavedWorkspaceMediaResult {
    try {
      const raw = String(dataUrlOrBase64 || '').trim();
      const match = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
      const mime = match ? match[1] : 'image/png';
      const b64 = (match ? match[2] : raw).replace(/\s+/g, '');
      const buf = Buffer.from(b64, 'base64');
      if (buf.length < 80) {
        return { ok: false, error: 'Image data was empty.' };
      }
      return this.saveBufferAsMedia(buf, mime, caption, subfolder, sourceUrl);
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed to save image.' };
    }
  }

  /**
   * Crop and resize any local (/api/wedoc/media/...) or remote (https://...) image
   * to fit a WeDoc page cleanly using native macOS sips (zero external dependencies).
   */
  async cropAndFitImage(params: {
    src: string;
    aspectRatio?: string;
    crop?: CropRegionPct;
    fitWidth?: number | 'full' | 'medium' | 'compact';
    caption?: string;
  }): Promise<SavedWorkspaceMediaResult> {
    const rawSrc = String(params.src || '').trim();
    if (!rawSrc) return { ok: false, error: 'Image URL is required.' };

    let inputPath: string | null = null;
    let tempDownloadPath: string | null = null;
    let sourceUrl = rawSrc;

    try {
      if (rawSrc.startsWith('/api/wedoc/media/')) {
        const fname = rawSrc.replace(/^\/api\/wedoc\/media\//, '').split('?')[0];
        inputPath = this.resolveMediaFilePath(fname);
      } else if (rawSrc.startsWith('/api/wedoc/image-proxy?')) {
        const u = new URL(rawSrc, 'http://localhost');
        const inner = u.searchParams.get('url') || '';
        if (inner) {
          sourceUrl = inner;
          const fetched = await this.fetchProxiedImage(inner);
          if (fetched.ok && fetched.buffer && fetched.contentType) {
            const saved = this.saveBufferAsMedia(fetched.buffer, fetched.contentType, params.caption || 'src', 'Cropped', inner);
            inputPath = saved.localPath || null;
            tempDownloadPath = inputPath;
          }
        }
      } else if (/^https?:\/\//i.test(rawSrc)) {
        const fetched = await this.fetchProxiedImage(rawSrc);
        if (!fetched.ok || !fetched.buffer || !fetched.contentType) {
          return { ok: false, error: fetched.error || 'Could not download source image to crop.' };
        }
        const saved = this.saveBufferAsMedia(fetched.buffer, fetched.contentType, params.caption || 'src', 'Cropped', rawSrc);
        inputPath = saved.localPath || null;
        tempDownloadPath = inputPath;
      }

      if (!inputPath || !fs.existsSync(inputPath)) {
        return { ok: false, error: 'Source image file could not be found.' };
      }

      // SVGs are resolution-independent vectors — return cleanly without raster sips crop
      if (inputPath.toLowerCase().endsWith('.svg')) {
        const fname = path.basename(inputPath);
        return {
          ok: true,
          fileName: fname,
          localPath: inputPath,
          viewUrl: `/api/wedoc/media/${encodeURIComponent(fname)}`,
          sourceUrl,
          contentType: 'image/svg+xml',
          isImage: true,
        };
      }

      const slug =
        String(params.caption || 'cropped-image')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || 'cropped-image';
      const outDir = this.resolveWorkspaceDownloadsDir('Cropped');
      const outFileName = `${slug}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.png`;
      const outPath = path.join(outDir, outFileName);

      if (process.platform === 'darwin' && fs.existsSync('/usr/bin/sips')) {
        // Convert to working PNG first so webp/jpeg/etc. crop cleanly with zero artifacts
        execFileSync('/usr/bin/sips', ['-s', 'format', 'png', inputPath, '--out', outPath], {
          timeout: 12000,
          stdio: 'ignore',
        });

        const dims = this.getImageDimensions(outPath);
        if (dims && dims.width > 0 && dims.height > 0) {
          let curW = dims.width;
          let curH = dims.height;

          // 1. Optional custom percentage crop box
          const c = params.crop;
          if (
            c &&
            (c.xPct !== undefined ||
              c.yPct !== undefined ||
              c.widthPct !== undefined ||
              c.heightPct !== undefined)
          ) {
            const xPct = Math.max(0, Math.min(95, Number(c.xPct ?? 0)));
            const yPct = Math.max(0, Math.min(95, Number(c.yPct ?? 0)));
            const wPct = Math.max(5, Math.min(100 - xPct, Number(c.widthPct ?? 100 - xPct)));
            const hPct = Math.max(5, Math.min(100 - yPct, Number(c.heightPct ?? 100 - yPct)));
            const offsetX = Math.round((xPct / 100) * curW);
            const offsetY = Math.round((yPct / 100) * curH);
            const cropW = Math.max(16, Math.round((wPct / 100) * curW));
            const cropH = Math.max(16, Math.round((hPct / 100) * curH));
            execFileSync(
              '/usr/bin/sips',
              ['--cropOffset', String(offsetY), String(offsetX), '--cropToHeightWidth', String(cropH), String(cropW), outPath],
              { timeout: 10000, stdio: 'ignore' },
            );
            curW = cropW;
            curH = cropH;
          }

          // 2. Optional centered aspect-ratio crop (e.g. "16:9", "4:3", "3:2", "1:1", "2:1", "9:16")
          const ratioMap: Record<string, number> = {
            '16:9': 16 / 9,
            '4:3': 4 / 3,
            '3:2': 3 / 2,
            '1:1': 1,
            '2:1': 2,
            '9:16': 9 / 16,
            '3:4': 3 / 4,
          };
          const targetRatio = params.aspectRatio ? ratioMap[String(params.aspectRatio).trim()] : undefined;
          if (targetRatio && curW > 0 && curH > 0) {
            const curRatio = curW / curH;
            let nextW = curW;
            let nextH = curH;
            if (curRatio > targetRatio * 1.01) {
              nextW = Math.max(16, Math.round(curH * targetRatio));
            } else if (curRatio < targetRatio * 0.99) {
              nextH = Math.max(16, Math.round(curW / targetRatio));
            }
            if (nextW !== curW || nextH !== curH) {
              const offX = Math.max(0, Math.floor((curW - nextW) / 2));
              const offY = Math.max(0, Math.floor((curH - nextH) / 2));
              execFileSync(
                '/usr/bin/sips',
                ['--cropOffset', String(offY), String(offX), '--cropToHeightWidth', String(nextH), String(nextW), outPath],
                { timeout: 10000, stdio: 'ignore' },
              );
              curW = nextW;
              curH = nextH;
            }
          }

          // 3. Optional page-fit width resize (downscale cleanly, never distort)
          let maxW = 0;
          if (params.fitWidth === 'full') maxW = 1200;
          else if (params.fitWidth === 'medium') maxW = 760;
          else if (params.fitWidth === 'compact') maxW = 480;
          else if (typeof params.fitWidth === 'number' && params.fitWidth >= 200) {
            maxW = Math.min(1800, Math.round(params.fitWidth));
          }
          if (maxW > 0 && curW > maxW) {
            execFileSync('/usr/bin/sips', ['--resampleWidth', String(maxW), outPath], {
              timeout: 10000,
              stdio: 'ignore',
            });
          }
        }

        const finalDims = this.getImageDimensions(outPath);
        const stat = fs.statSync(outPath);
        return {
          ok: true,
          fileName: outFileName,
          localPath: outPath,
          viewUrl: `/api/wedoc/media/${encodeURIComponent(outFileName)}`,
          sourceUrl,
          sizeBytes: stat.size,
          width: finalDims?.width,
          height: finalDims?.height,
          contentType: 'image/png',
          isImage: true,
        };
      }

      // Windows native crop/resize via built-in PowerShell + System.Drawing (zero extra dependencies)
      if (process.platform === 'win32') {
        try {
          const ratioMap: Record<string, number> = {
            '16:9': 16 / 9,
            '4:3': 4 / 3,
            '3:2': 3 / 2,
            '1:1': 1,
            '2:1': 2,
            '9:16': 9 / 16,
            '3:4': 3 / 4,
          };
          const targetRatio = params.aspectRatio
            ? ratioMap[String(params.aspectRatio).trim()] || 0
            : 0;
          let maxW = 0;
          if (params.fitWidth === 'full') maxW = 1200;
          else if (params.fitWidth === 'medium') maxW = 760;
          else if (params.fitWidth === 'compact') maxW = 480;
          else if (typeof params.fitWidth === 'number' && params.fitWidth >= 200) {
            maxW = Math.min(1800, Math.round(params.fitWidth));
          }
          const c = params.crop;
          const hasCrop = Boolean(
            c &&
              (c.xPct !== undefined ||
                c.yPct !== undefined ||
                c.widthPct !== undefined ||
                c.heightPct !== undefined),
          );
          const xPct = hasCrop ? Math.max(0, Math.min(95, Number(c?.xPct ?? 0))) : 0;
          const yPct = hasCrop ? Math.max(0, Math.min(95, Number(c?.yPct ?? 0))) : 0;
          const wPct = hasCrop
            ? Math.max(5, Math.min(100 - xPct, Number(c?.widthPct ?? 100 - xPct)))
            : 100;
          const hPct = hasCrop
            ? Math.max(5, Math.min(100 - yPct, Number(c?.heightPct ?? 100 - yPct)))
            : 100;

          const psScript = [
            'Add-Type -AssemblyName System.Drawing;',
            '$img = [System.Drawing.Image]::FromFile($env:WEDOC_IN);',
            '$w = $img.Width; $h = $img.Height;',
            '$x = [int][Math]::Round(($env:WEDOC_XP / 100.0) * $w);',
            '$y = [int][Math]::Round(($env:WEDOC_YP / 100.0) * $h);',
            '$cw = [int][Math]::Max(16, [Math]::Round(($env:WEDOC_WP / 100.0) * $w));',
            '$ch = [int][Math]::Max(16, [Math]::Round(($env:WEDOC_HP / 100.0) * $h));',
            'if ($x + $cw -gt $w) { $cw = $w - $x };',
            'if ($y + $ch -gt $h) { $ch = $h - $y };',
            '$tr = [double]$env:WEDOC_RATIO;',
            'if ($tr -gt 0) {',
            '  $cr = $cw / [double]$ch;',
            '  if ($cr -gt ($tr * 1.01)) { $nw = [int][Math]::Max(16, [Math]::Round($ch * $tr)); $x += [int][Math]::Floor(($cw - $nw) / 2); $cw = $nw }',
            '  elseif ($cr -lt ($tr * 0.99)) { $nh = [int][Math]::Max(16, [Math]::Round($cw / $tr)); $y += [int][Math]::Floor(($ch - $nh) / 2); $ch = $nh }',
            '}',
            '$dw = $cw; $dh = $ch; $mw = [int]$env:WEDOC_MAXW;',
            'if ($mw -gt 0 -and $dw -gt $mw) { $dh = [int][Math]::Max(16, [Math]::Round($dh * ($mw / [double]$dw))); $dw = $mw }',
            '$bmp = New-Object System.Drawing.Bitmap($dw, $dh);',
            '$g = [System.Drawing.Graphics]::FromImage($bmp);',
            '$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic;',
            '$g.DrawImage($img, (New-Object System.Drawing.Rectangle(0,0,$dw,$dh)), (New-Object System.Drawing.Rectangle($x,$y,$cw,$ch)), [System.Drawing.GraphicsUnit]::Pixel);',
            '$bmp.Save($env:WEDOC_OUT, [System.Drawing.Imaging.ImageFormat]::Png);',
            '$g.Dispose(); $bmp.Dispose(); $img.Dispose();',
          ].join(' ');

          execFileSync(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command', psScript],
            {
              timeout: 15000,
              stdio: 'ignore',
              windowsHide: true,
              env: {
                ...process.env,
                WEDOC_IN: inputPath,
                WEDOC_OUT: outPath,
                WEDOC_XP: String(xPct),
                WEDOC_YP: String(yPct),
                WEDOC_WP: String(wPct),
                WEDOC_HP: String(hPct),
                WEDOC_RATIO: String(targetRatio),
                WEDOC_MAXW: String(maxW),
              },
            },
          );
          if (fs.existsSync(outPath) && fs.statSync(outPath).size > 100) {
            const finalDims = this.getImageDimensions(outPath);
            const stat = fs.statSync(outPath);
            return {
              ok: true,
              fileName: outFileName,
              localPath: outPath,
              viewUrl: `/api/wedoc/media/${encodeURIComponent(outFileName)}`,
              sourceUrl,
              sizeBytes: stat.size,
              width: finalDims?.width,
              height: finalDims?.height,
              contentType: 'image/png',
              isImage: true,
            };
          }
        } catch {}
      }

      // Linux / POSIX native crop/resize via Python Pillow (PIL) or ImageMagick (magick/convert)
      if (process.platform !== 'darwin' && process.platform !== 'win32') {
        const ratioMap: Record<string, number> = {
          '16:9': 16 / 9,
          '4:3': 4 / 3,
          '3:2': 3 / 2,
          '1:1': 1,
          '2:1': 2,
          '9:16': 9 / 16,
          '3:4': 3 / 4,
        };
        const targetRatio = params.aspectRatio
          ? ratioMap[String(params.aspectRatio).trim()] || 0
          : 0;
        let maxW = 0;
        if (params.fitWidth === 'full') maxW = 1200;
        else if (params.fitWidth === 'medium') maxW = 760;
        else if (params.fitWidth === 'compact') maxW = 480;
        else if (typeof params.fitWidth === 'number' && params.fitWidth >= 200) {
          maxW = Math.min(1800, Math.round(params.fitWidth));
        }
        const c = params.crop;
        const hasCrop = Boolean(
          c &&
            (c.xPct !== undefined ||
              c.yPct !== undefined ||
              c.widthPct !== undefined ||
              c.heightPct !== undefined),
        );
        const xPct = hasCrop ? Math.max(0, Math.min(95, Number(c?.xPct ?? 0))) : 0;
        const yPct = hasCrop ? Math.max(0, Math.min(95, Number(c?.yPct ?? 0))) : 0;
        const wPct = hasCrop
          ? Math.max(5, Math.min(100 - xPct, Number(c?.widthPct ?? 100 - xPct)))
          : 100;
        const hPct = hasCrop
          ? Math.max(5, Math.min(100 - yPct, Number(c?.heightPct ?? 100 - yPct)))
          : 100;

        // Try Python3 + Pillow first
        try {
          const pyCode = [
            'import os, math',
            'from PIL import Image',
            'img = Image.open(os.environ["WEDOC_IN"]).convert("RGBA")',
            'w, h = img.size',
            'x = int(round((float(os.environ["WEDOC_XP"]) / 100.0) * w))',
            'y = int(round((float(os.environ["WEDOC_YP"]) / 100.0) * h))',
            'cw = max(16, int(round((float(os.environ["WEDOC_WP"]) / 100.0) * w)))',
            'ch = max(16, int(round((float(os.environ["WEDOC_HP"]) / 100.0) * h)))',
            'cw = min(cw, w - x); ch = min(ch, h - y)',
            'tr = float(os.environ["WEDOC_RATIO"])',
            'if tr > 0:',
            '    cr = cw / float(ch)',
            '    if cr > tr * 1.01:',
            '        nw = max(16, int(round(ch * tr))); x += (cw - nw) // 2; cw = nw',
            '    elif cr < tr * 0.99:',
            '        nh = max(16, int(round(cw / tr))); y += (ch - nh) // 2; ch = nh',
            'img = img.crop((x, y, x + cw, y + ch))',
            'mw = int(os.environ["WEDOC_MAXW"])',
            'if mw > 0 and img.width > mw:',
            '    nh = max(16, int(round(img.height * (mw / float(img.width)))))',
            '    img = img.resize((mw, nh), Image.LANCZOS)',
            'img.save(os.environ["WEDOC_OUT"], "PNG")',
          ].join('\n');
          execFileSync('python3', ['-c', pyCode], {
            timeout: 15000,
            stdio: 'ignore',
            env: {
              ...process.env,
              WEDOC_IN: inputPath,
              WEDOC_OUT: outPath,
              WEDOC_XP: String(xPct),
              WEDOC_YP: String(yPct),
              WEDOC_WP: String(wPct),
              WEDOC_HP: String(hPct),
              WEDOC_RATIO: String(targetRatio),
              WEDOC_MAXW: String(maxW),
            },
          });
          if (fs.existsSync(outPath) && fs.statSync(outPath).size > 100) {
            const finalDims = this.getImageDimensions(outPath);
            const stat = fs.statSync(outPath);
            return {
              ok: true,
              fileName: outFileName,
              localPath: outPath,
              viewUrl: `/api/wedoc/media/${encodeURIComponent(outFileName)}`,
              sourceUrl,
              sizeBytes: stat.size,
              width: finalDims?.width,
              height: finalDims?.height,
              contentType: 'image/png',
              isImage: true,
            };
          }
        } catch {}

        // Try ImageMagick (magick or convert) as second Linux native option
        for (const bin of ['magick', 'convert']) {
          try {
            const dims = this.getImageDimensions(inputPath);
            if (!dims) break;
            let x = Math.round((xPct / 100) * dims.width);
            let y = Math.round((yPct / 100) * dims.height);
            let cw = Math.max(16, Math.min(dims.width - x, Math.round((wPct / 100) * dims.width)));
            let ch = Math.max(16, Math.min(dims.height - y, Math.round((hPct / 100) * dims.height)));
            if (targetRatio > 0) {
              const cr = cw / ch;
              if (cr > targetRatio * 1.01) {
                const nw = Math.max(16, Math.round(ch * targetRatio));
                x += Math.floor((cw - nw) / 2);
                cw = nw;
              } else if (cr < targetRatio * 0.99) {
                const nh = Math.max(16, Math.round(cw / targetRatio));
                y += Math.floor((ch - nh) / 2);
                ch = nh;
              }
            }
            const args = [inputPath, '-crop', `${cw}x${ch}+${x}+${y}`, '+repage'];
            if (maxW > 0 && cw > maxW) {
              args.push('-resize', `${maxW}x`);
            }
            args.push(`png:${outPath}`);
            execFileSync(bin, args, { timeout: 15000, stdio: 'ignore' });
            if (fs.existsSync(outPath) && fs.statSync(outPath).size > 100) {
              const finalDims = this.getImageDimensions(outPath);
              const stat = fs.statSync(outPath);
              return {
                ok: true,
                fileName: outFileName,
                localPath: outPath,
                viewUrl: `/api/wedoc/media/${encodeURIComponent(outFileName)}`,
                sourceUrl,
                sizeBytes: stat.size,
                width: finalDims?.width,
                height: finalDims?.height,
                contentType: 'image/png',
                isImage: true,
              };
            }
          } catch {}
        }
      }

      // Universal fallback: preserve original extension so MIME matches if no native cropper ran
      const origExt = path.extname(inputPath).toLowerCase() || '.png';
      const fallbackName =
        origExt === '.png' ? outFileName : outFileName.replace(/\.png$/i, origExt);
      const fallbackPath = path.join(outDir, fallbackName);
      fs.copyFileSync(inputPath, fallbackPath);
      const finalDims = this.getImageDimensions(fallbackPath);
      const stat = fs.statSync(fallbackPath);
      const mimeByExt: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
      };
      return {
        ok: true,
        fileName: fallbackName,
        localPath: fallbackPath,
        viewUrl: `/api/wedoc/media/${encodeURIComponent(fallbackName)}`,
        sourceUrl,
        sizeBytes: stat.size,
        width: finalDims?.width,
        height: finalDims?.height,
        contentType: mimeByExt[origExt] || 'image/png',
        isImage: true,
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed to crop and fit image.' };
    } finally {
      if (tempDownloadPath && tempDownloadPath !== inputPath) {
        try {
          fs.unlinkSync(tempDownloadPath);
        } catch {}
      }
    }
  }

  /**
   * Save a clean sanitized SVG diagram/chart/visual locally so ANY AI model (even Ollama/Claude)
   * can generate crisp vector visuals that display in Chat and on WeDoc pages.
   */
  saveSvgVisual(params: {
    title: string;
    svgCode: string;
  }): SavedWorkspaceMediaResult {
    const raw = String(params.svgCode || '').trim();
    if (!raw.includes('<svg')) {
      return { ok: false, error: 'Valid <svg> markup is required.' };
    }
    const match = raw.match(/<svg[\s\S]*<\/svg>/i);
    if (!match) {
      return { ok: false, error: 'Could not extract complete <svg>...</svg> block.' };
    }
    // Strip any script tags, foreignObject, or inline event handlers for strict safety
    let safeSvg = match[0]
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript:/gi, '');
    if (!/xmlns=/i.test(safeSvg)) {
      safeSvg = safeSvg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    const buf = Buffer.from(safeSvg, 'utf8');
    return this.saveBufferAsMedia(buf, 'image/svg+xml', params.title || 'diagram', 'Generated');
  }

  /**
   * Generate an AI image using whichever image-capable provider the user has configured
   * (Google Gemini / Imagen or OpenAI / OpenAI-compatible / OpenRouter).
   * Automatically crops & fits the generated image to the requested WeDoc page dimensions.
   */
  async generateAiImage(params: {
    prompt: string;
    config?: {
      provider?: string;
      geminiApiKey?: string;
      geminiModel?: string;
      openaiBaseUrl?: string;
      openaiApiKey?: string;
      openaiModel?: string;
    };
    aspectRatio?: string;
    fitWidth?: number | 'full' | 'medium' | 'compact';
    caption?: string;
  }): Promise<SavedWorkspaceMediaResult> {
    const promptText = String(params.prompt || '').trim();
    if (!promptText) {
      return { ok: false, error: 'Image prompt is required.' };
    }

    const cfg = params.config || {};
    const provider = String(cfg.provider || 'ollama').toLowerCase();
    const geminiKey = String(cfg.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
    const openaiKey = String(cfg.openaiApiKey || process.env.OPENAI_API_KEY || '').trim();
    const openaiBase = String(cfg.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');

    const applyPostFit = async (saved: SavedWorkspaceMediaResult): Promise<SavedWorkspaceMediaResult> => {
      if (!saved.ok || !saved.viewUrl) return saved;
      if (params.aspectRatio || params.fitWidth) {
        const fitted = await this.cropAndFitImage({
          src: saved.viewUrl,
          aspectRatio: params.aspectRatio,
          fitWidth: params.fitWidth || 'medium',
          caption: params.caption || promptText.slice(0, 40),
        });
        if (fitted.ok) return fitted;
      }
      return saved;
    };

    // Determine provider order: prefer active provider if capable, otherwise fallback to any configured image-capable key
    const tryOrder: Array<'gemini' | 'openai'> = [];
    if (provider === 'gemini' && geminiKey) tryOrder.push('gemini');
    if (provider === 'openai' && (openaiKey || /localhost|127\.0\.0\.1/i.test(openaiBase))) tryOrder.push('openai');
    if (geminiKey && !tryOrder.includes('gemini')) tryOrder.push('gemini');
    if (openaiKey && !tryOrder.includes('openai')) tryOrder.push('openai');

    if (tryOrder.length === 0) {
      return {
        ok: false,
        modelSupportsImageGeneration: false,
        error: `Current provider "${provider}" does not support native raster image generation. Add a Google Gemini or OpenAI API key in Providers to generate AI photos/artwork, or use create_svg_visual for diagrams and find_web_images for real photographs.`,
      };
    }

    const errors: string[] = [];

    for (const target of tryOrder) {
      if (target === 'gemini') {
        // 1a. Try Gemini native image generation models (generateContent with responseModalities: IMAGE)
        const geminiModels = [
          cfg.geminiModel && /image/i.test(cfg.geminiModel) ? cfg.geminiModel : '',
          'gemini-2.5-flash-image',
          'gemini-2.0-flash-exp-image-generation',
        ].filter(Boolean);

        for (const mName of geminiModels) {
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mName)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts: [{ text: promptText }] }],
                generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
              }),
            });
            if (!res.ok) {
              const txt = await res.text().catch(() => '');
              errors.push(`Gemini ${mName} (${res.status}): ${txt.slice(0, 140)}`);
              continue;
            }
            const data = (await res.json()) as any;
            const parts = data?.candidates?.[0]?.content?.parts || [];
            const imgPart = parts.find((p: any) => p?.inlineData?.data);
            if (imgPart?.inlineData?.data) {
              const mime = imgPart.inlineData.mimeType || 'image/png';
              const buf = Buffer.from(imgPart.inlineData.data, 'base64');
              const saved = this.saveBufferAsMedia(
                buf,
                mime,
                params.caption || promptText.slice(0, 42),
                'Generated',
              );
              if (saved.ok) return applyPostFit(saved);
            }
          } catch (err: any) {
            errors.push(`Gemini ${mName}: ${err?.message || 'failed'}`);
          }
        }

        // 1b. Try Imagen 3 predict endpoint on Gemini API
        try {
          const imagenUrl = `https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=${encodeURIComponent(geminiKey)}`;
          const validImagenRatios = new Set(['1:1', '3:4', '4:3', '9:16', '16:9']);
          const ratio = params.aspectRatio && validImagenRatios.has(params.aspectRatio) ? params.aspectRatio : '16:9';
          const res = await fetch(imagenUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              instances: [{ prompt: promptText }],
              parameters: { sampleCount: 1, aspectRatio: ratio },
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as any;
            const pred = data?.predictions?.[0];
            if (pred?.bytesBase64Encoded) {
              const mime = pred.mimeType || 'image/png';
              const buf = Buffer.from(pred.bytesBase64Encoded, 'base64');
              const saved = this.saveBufferAsMedia(
                buf,
                mime,
                params.caption || promptText.slice(0, 42),
                'Generated',
              );
              if (saved.ok) return applyPostFit(saved);
            }
          } else {
            const txt = await res.text().catch(() => '');
            errors.push(`Imagen 3 (${res.status}): ${txt.slice(0, 140)}`);
          }
        } catch (err: any) {
          errors.push(`Imagen 3: ${err?.message || 'failed'}`);
        }
      }

      if (target === 'openai') {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (openaiKey) headers.Authorization = `Bearer ${openaiKey}`;
        if (openaiBase.includes('openrouter.ai')) {
          headers['HTTP-Referer'] = 'https://getwedoc.github.io';
          headers['X-Title'] = 'WeDoc';
        }

        // 2a. OpenRouter multimodal image generation if on openrouter.ai
        if (openaiBase.includes('openrouter.ai')) {
          const orModels = [
            cfg.openaiModel && /image|flux|gemini-2\.5-flash-image/i.test(cfg.openaiModel)
              ? cfg.openaiModel
              : 'google/gemini-2.5-flash-image-preview',
          ];
          for (const mName of orModels) {
            try {
              const res = await fetch(`${openaiBase}/chat/completions`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                  model: mName,
                  modalities: ['image', 'text'],
                  messages: [{ role: 'user', content: promptText }],
                }),
              });
              if (res.ok) {
                const data = (await res.json()) as any;
                const msg = data?.choices?.[0]?.message;
                const imgUrl =
                  msg?.images?.[0]?.image_url?.url ||
                  msg?.images?.[0]?.url ||
                  '';
                if (imgUrl.startsWith('data:image/')) {
                  const saved = this.saveScreenshotDataUrl(
                    imgUrl,
                    params.caption || promptText.slice(0, 42),
                    '',
                    'Generated',
                  );
                  if (saved.ok) return applyPostFit(saved);
                } else if (/^https?:\/\//i.test(imgUrl)) {
                  const fetched = await this.fetchProxiedImage(imgUrl);
                  if (fetched.ok && fetched.buffer && fetched.contentType) {
                    const saved = this.saveBufferAsMedia(
                      fetched.buffer,
                      fetched.contentType,
                      params.caption || promptText.slice(0, 42),
                      'Generated',
                      imgUrl,
                    );
                    if (saved.ok) return applyPostFit(saved);
                  }
                }
              }
            } catch (err: any) {
              errors.push(`OpenRouter image: ${err?.message || 'failed'}`);
            }
          }
        }

        // 2b. Standard OpenAI / compatible /images/generations endpoint
        const sizeForRatio =
          params.aspectRatio === '16:9' || params.aspectRatio === '3:2' || params.aspectRatio === '2:1'
            ? '1536x1024'
            : params.aspectRatio === '9:16' || params.aspectRatio === '3:4'
              ? '1024x1536'
              : '1024x1024';

        const imgModels = ['gpt-image-1', 'dall-e-3'];
        for (const imgModel of imgModels) {
          try {
            const payload: any = {
              model: imgModel,
              prompt: promptText,
              n: 1,
              size: imgModel === 'dall-e-3'
                ? sizeForRatio === '1536x1024'
                  ? '1792x1024'
                  : sizeForRatio === '1024x1536'
                    ? '1024x1792'
                    : '1024x1024'
                : sizeForRatio,
            };
            if (imgModel === 'dall-e-3') payload.response_format = 'b64_json';
            const res = await fetch(`${openaiBase}/images/generations`, {
              method: 'POST',
              headers,
              body: JSON.stringify(payload),
            });
            if (!res.ok) {
              const txt = await res.text().catch(() => '');
              errors.push(`${imgModel} (${res.status}): ${txt.slice(0, 140)}`);
              continue;
            }
            const data = (await res.json()) as any;
            const item = data?.data?.[0];
            if (item?.b64_json) {
              const buf = Buffer.from(item.b64_json, 'base64');
              const saved = this.saveBufferAsMedia(
                buf,
                'image/png',
                params.caption || promptText.slice(0, 42),
                'Generated',
              );
              if (saved.ok) return applyPostFit(saved);
            } else if (item?.url) {
              const fetched = await this.fetchProxiedImage(item.url);
              if (fetched.ok && fetched.buffer && fetched.contentType) {
                const saved = this.saveBufferAsMedia(
                  fetched.buffer,
                  fetched.contentType,
                  params.caption || promptText.slice(0, 42),
                  'Generated',
                  item.url,
                );
                if (saved.ok) return applyPostFit(saved);
              }
            }
          } catch (err: any) {
            errors.push(`${imgModel}: ${err?.message || 'failed'}`);
          }
        }
      }
    }

    return {
      ok: false,
      modelSupportsImageGeneration: false,
      error: errors.slice(0, 2).join(' | ') || 'Active model did not return a generated image.',
    };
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
   * Search Wikipedia PageImages, Wikimedia Commons, and Openverse for relevant, direct, verified images.
   * When `localize` is true (default), downloads and verifies images locally into `/api/wedoc/media/...`
   * so they ALWAYS display reliably in both AI Chat and WeDoc Work Pages (even offline!).
   */
  async findImages(
    query: string,
    limit = 6,
    localize = true,
  ): Promise<{
    ok: boolean;
    query: string;
    images: Array<{
      url: string;
      viewUrl: string;
      alt: string;
      sourceUrl: string;
      source: string;
      width?: number;
      height?: number;
    }>;
  }> {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) return { ok: false, query: '', images: [] };
    const cap = Math.max(1, Math.min(8, Number(limit) || 5));
    const candidates: Array<{ url: string; alt: string; sourceUrl: string; source: string }> = [];
    const seen = new Set<string>();

    const pushCandidate = (url: string, alt: string, sourceUrl: string, source: string) => {
      const u = String(url || '').trim();
      if (!/^https?:\/\//i.test(u) || seen.has(u)) return;
      if (/favicon|spacer|1x1|logo_wiki|commons-logo/i.test(u)) return;
      seen.add(u);
      candidates.push({
        url: u,
        alt: String(alt || cleanQuery).slice(0, 120),
        sourceUrl: sourceUrl || u,
        source,
      });
    };

    // 1. Wikipedia Lead PageImage API (highest relevance canonical image for concepts, anatomy, people, devices, places)
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6500);
      const wpUrl = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(cleanQuery)}&gsrlimit=4&prop=pageimages|info&inprop=url&pithumbsize=1200&format=json`;
      const res = await fetch(wpUrl, {
        headers: { 'User-Agent': 'WeDoc/2.6 (https://getwedoc.github.io)' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as any;
        const pages = Object.values(data?.query?.pages || {}) as Array<any>;
        pages.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
        for (const p of pages) {
          const thumb = p?.thumbnail?.source;
          if (thumb) {
            pushCandidate(thumb, p.title || cleanQuery, p.fullurl || thumb, 'wikipedia');
          }
        }
      }
    } catch {}

    // 2. Wikimedia Commons ImageInfo API (direct high-res PNG/JPEG rasterized thumbs of diagrams & photos)
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(cleanQuery)}&gsrlimit=${cap + 3}&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1200&format=json`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'WeDoc/2.6 (https://getwedoc.github.io)' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as any;
        const pages = Object.values(data?.query?.pages || {}) as Array<any>;
        pages.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
        for (const p of pages) {
          const info = p.imageinfo?.[0];
          const mime = String(info?.mime || '').toLowerCase();
          if (!mime.startsWith('image/') || mime.includes('tiff') || mime.includes('djvu')) continue;
          const imgUrl = info?.thumburl || info?.url || '';
          const descUrl = info?.descriptionurl || imgUrl;
          const cleanTitle = String(p.title || '')
            .replace(/^File:/i, '')
            .replace(/\.[a-z0-9]{2,5}$/i, '');
          pushCandidate(imgUrl, cleanTitle, descUrl, 'wikimedia-commons');
        }
      }
    } catch {}

    // 3. Openverse Creative Commons API
    if (candidates.length < cap + 2) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6500);
        const res = await fetch(
          `https://api.openverse.org/v1/images/?q=${encodeURIComponent(cleanQuery)}&page_size=${cap + 2}`,
          {
            headers: { 'User-Agent': 'WeDoc/2.6 (https://getwedoc.github.io)' },
            signal: controller.signal,
          },
        );
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as {
            results?: Array<{ url?: string; thumbnail?: string; title?: string; foreign_landing_url?: string }>;
          };
          for (const item of data?.results || []) {
            const bestUrl = item.thumbnail || item.url;
            if (bestUrl) {
              pushCandidate(
                bestUrl,
                item.title || cleanQuery,
                item.foreign_landing_url || item.url || bestUrl,
                'openverse',
              );
            }
          }
        }
      } catch {}
    }

    const images: Array<{
      url: string;
      viewUrl: string;
      alt: string;
      sourceUrl: string;
      source: string;
      width?: number;
      height?: number;
    }> = [];

    if (!localize) {
      for (const c of candidates.slice(0, cap)) {
        images.push({ ...c, viewUrl: `/api/wedoc/image-proxy?url=${encodeURIComponent(c.url)}` });
      }
      return { ok: images.length > 0, query: cleanQuery, images };
    }

    // Verify and localize candidates into /api/wedoc/media/... so they NEVER break in Chat or Work Pages
    for (const c of candidates) {
      if (images.length >= cap) break;
      const fetched = await this.fetchProxiedImage(c.url);
      if (fetched.ok && fetched.buffer && fetched.contentType) {
        const saved = this.saveBufferAsMedia(
          fetched.buffer,
          fetched.contentType,
          c.alt || cleanQuery,
          '',
          c.sourceUrl,
        );
        if (saved.ok && saved.viewUrl) {
          images.push({
            url: saved.viewUrl,
            viewUrl: saved.viewUrl,
            alt: c.alt,
            sourceUrl: c.sourceUrl,
            source: c.source,
            width: saved.width,
            height: saved.height,
          });
        }
      }
    }

    return { ok: images.length > 0, query: cleanQuery, images };
  }

  /**
   * Automatically verify and localize external `![alt](https://...)` and `<img src="https://...">` images
   * before rendering in AI Chat OR writing to a WeDoc page. Handles balanced parentheses in Wikimedia URLs,
   * optional markdown titles, and linked images. Downloads verified images locally into `/api/wedoc/media/...`
   * so they render 100% reliably offline and online.
   */
  async materializeMarkdownImages(markdown: string): Promise<string> {
    const src = String(markdown || '');
    if (!src.includes('![') && !src.includes('<img')) return src;

    // Extract markdown images with balanced parentheses support
    const matches: Array<{ full: string; alt: string; url: string; kind: 'md' | 'html' }> = [];

    let i = 0;
    while (i < src.length && matches.length < 12) {
      if (src[i] === '!' && src[i + 1] === '[') {
        const altClose = src.indexOf(']', i + 2);
        if (altClose !== -1 && src[altClose + 1] === '(') {
          let depth = 0;
          let j = altClose + 1;
          while (j < src.length) {
            if (src[j] === '(') depth += 1;
            else if (src[j] === ')') {
              depth -= 1;
              if (depth === 0) break;
            }
            j += 1;
          }
          if (depth === 0 && j < src.length) {
            const alt = src.slice(i + 2, altClose).trim();
            let rawTarget = src.slice(altClose + 2, j).trim();
            if (rawTarget.startsWith('<') && rawTarget.includes('>')) {
              rawTarget = rawTarget.slice(1, rawTarget.indexOf('>')).trim();
            } else {
              const titleSplit = rawTarget.match(/^(\S+)\s+["'(].*$/);
              if (titleSplit) rawTarget = titleSplit[1];
            }
            if (/^https?:\/\//i.test(rawTarget)) {
              matches.push({
                full: src.slice(i, j + 1),
                alt,
                url: rawTarget,
                kind: 'md',
              });
            }
            i = j + 1;
            continue;
          }
        }
      }
      i += 1;
    }

    // Also catch raw HTML <img src="https://..."> tags
    const htmlImgRe = /<img\b[^>]*\bsrc=["'](https?:\/\/[^"']+)["'][^>]*>/gi;
    let hm: RegExpExecArray | null;
    while ((hm = htmlImgRe.exec(src)) !== null && matches.length < 12) {
      const altM = hm[0].match(/\balt=["']([^"']*)["']/i);
      matches.push({
        full: hm[0],
        alt: altM ? altM[1] : '',
        url: hm[1],
        kind: 'html',
      });
    }

    if (matches.length === 0) return src;

    let result = src;
    for (const item of matches) {
      let replacement = '';
      const fetched = await this.fetchProxiedImage(item.url);
      if (fetched.ok && fetched.buffer && fetched.contentType) {
        const saved = this.saveBufferAsMedia(
          fetched.buffer,
          fetched.contentType,
          item.alt || 'figure',
          '',
          item.url,
        );
        if (saved.ok && saved.viewUrl) {
          replacement =
            item.kind === 'html'
              ? item.full.replace(item.url, saved.viewUrl)
              : `![${item.alt}](${saved.viewUrl})`;
        }
      }

      if (!replacement) {
        // Blocked or dead external URL — try resolving a real open diagram/photo matching alt text
        let resolvedFallback = false;
        const cleanAlt = item.alt.replace(/[^a-zA-Z0-9\s-]/g, ' ').trim();
        if (cleanAlt.length >= 4) {
          const found = await this.findImages(cleanAlt, 1, true);
          if (found.ok && found.images[0]?.viewUrl) {
            const localViewUrl = found.images[0].viewUrl;
            replacement =
              item.kind === 'html'
                ? item.full.replace(item.url, localViewUrl)
                : `![${item.alt}](${localViewUrl})\n*Source: [${found.images[0].sourceUrl}](${found.images[0].sourceUrl})*`;
            resolvedFallback = true;
          }
        }
        if (!resolvedFallback) {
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
