import { Injectable } from '@nestjs/common';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getWedocAppSupportDir } from './wedoc-paths.util';
import { WedocWebResearchService } from './wedoc-web-research.service';
import { WedocAiConfigDto } from './wedoc.service';

export interface BrowserUseStreamEvent {
  event: 'status' | 'log' | 'frame' | 'done' | 'error' | 'health';
  [key: string]: any;
}

export interface BrowserUseRunResult {
  ok: boolean;
  status?: string;
  finalResult?: string;
  steps?: number;
  durationSeconds?: number;
  visitedUrls?: Array<{ url: string; title: string }>;
  error?: string;
}

@Injectable()
export class WedocBrowserUseService {
  constructor(private readonly webResearch: WedocWebResearchService) {}

  private resolveEngineDir(): string | null {
    const appSupport = getWedocAppSupportDir();
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    const candidates = [
      process.env.WEDOC_BROWSER_USE_DIR || '',
      path.resolve(process.cwd(), '..', '..', 'packages', 'wedoc-browser-use'),
      path.resolve(process.cwd(), 'packages', 'wedoc-browser-use'),
      path.resolve(__dirname, '..', '..', '..', '..', '..', 'packages', 'wedoc-browser-use'),
      resourcesPath ? path.join(resourcesPath, 'wedoc-browser-use') : '',
      '/Applications/WeDoc.app/Contents/Resources/wedoc-browser-use',
      path.join(appSupport, 'wedoc-browser-use'),
    ].filter(Boolean);

    for (const dir of candidates) {
      if (fs.existsSync(path.join(dir, 'wedoc_browser_runner.py'))) {
        return dir;
      }
    }
    return null;
  }

  private resolvePythonBin(engineDir: string): string | null {
    const appSupport = getWedocAppSupportDir();
    const candidates =
      process.platform === 'win32'
        ? [
            path.join(engineDir, '.venv', 'Scripts', 'python.exe'),
            path.join(appSupport, 'wedoc-browser-use', '.venv', 'Scripts', 'python.exe'),
          ]
        : [
            path.join(engineDir, '.venv', 'bin', 'python3'),
            path.join(engineDir, '.venv', 'bin', 'python'),
            path.join(appSupport, 'wedoc-browser-use', '.venv', 'bin', 'python3'),
          ];
    for (const py of candidates) {
      if (fs.existsSync(py)) return py;
    }
    return null;
  }

  async getStatus(): Promise<{
    ok: boolean;
    ready: boolean;
    version?: string;
    python?: string;
    chromePath?: string | null;
    chromeAvailable?: boolean;
    engineDir?: string | null;
    error?: string;
  }> {
    const engineDir = this.resolveEngineDir();
    const pythonBin = engineDir ? this.resolvePythonBin(engineDir) : null;
    if (!engineDir || !pythonBin) {
      // Built-in zero-setup Node.js Deep Research engine is always available on Windows, Linux, and macOS
      return {
        ok: true,
        ready: true,
        version: 'wedoc-native-2.7',
        python: 'built-in-node',
        chromePath: null,
        chromeAvailable: true,
        engineDir: engineDir || null,
      };
    }

    const runnerPath = path.join(engineDir, 'wedoc_browser_runner.py');
    return new Promise((resolve) => {
      const child = spawn(pythonBin, [runnerPath, '--health'], {
        cwd: engineDir,
        env: { ...process.env, PYTHONUNBUFFERED: '1' },
      });
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve({ ok: false, ready: false, engineDir, error: 'Health check timed out.' });
      }, 10000);

      child.stdout.on('data', (d) => (out += d.toString()));
      child.stderr.on('data', (d) => (err += d.toString()));
      child.on('error', (e) => {
        clearTimeout(timer);
        resolve({ ok: false, ready: false, engineDir, error: e.message });
      });
      child.on('close', () => {
        clearTimeout(timer);
        const lines = out.trim().split('\n').filter(Boolean);
        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            const parsed = JSON.parse(lines[i]);
            if (parsed.event === 'health') {
              resolve({
                ok: Boolean(parsed.ok),
                ready: Boolean(parsed.ok && parsed.chromeAvailable),
                version: parsed.version,
                python: parsed.python,
                chromePath: parsed.chromePath,
                chromeAvailable: parsed.chromeAvailable,
                engineDir,
                error: parsed.error,
              });
              return;
            }
          } catch {}
        }
        resolve({
          ok: false,
          ready: false,
          engineDir,
          error: err.trim().slice(0, 300) || 'Health check returned no status.',
        });
      });
    });
  }

  private async runNativeZeroSetupResearch(
    params: {
      task: string;
      startUrl?: string;
      visitedUrls?: Array<{ url: string; title?: string }>;
    },
    onEvent?: (ev: BrowserUseStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<BrowserUseRunResult> {
    const startedAt = Date.now();
    const visited: Array<{ url: string; title: string }> = [];
    const emit = (ev: BrowserUseStreamEvent) => {
      try {
        onEvent?.(ev);
      } catch {}
    };

    if (signal?.aborted) {
      emit({ event: 'error', error: 'Stopped by you.', visitedUrls: [] });
      return { ok: false, error: 'Stopped by you.', visitedUrls: [] };
    }

    emit({
      event: 'status',
      stage: 'starting',
      message: 'Running WeDoc built-in Deep Research engine (zero-setup mode)...',
    });

    const query = String(params.task || '').trim();
    const candidateUrls: Array<{ url: string; title: string; snippet?: string }> = [];
    if (params.startUrl && /^https?:\/\//i.test(params.startUrl)) {
      candidateUrls.push({ url: params.startUrl, title: params.startUrl });
    }

    emit({ event: 'log', message: `Searching public web sources for: ${query}` });
    try {
      const searchRes = await this.webResearch.webSearch(query, 6);
      for (const hit of searchRes?.results || []) {
        if (hit?.url && !candidateUrls.some((c) => c.url === hit.url)) {
          candidateUrls.push({
            url: hit.url,
            title: hit.title || hit.url,
            snippet: hit.snippet,
          });
        }
      }
    } catch {}

    const extracts: Array<{ title: string; url: string; excerpt: string }> = [];
    const targets = candidateUrls.slice(0, 4);
    let step = 0;

    for (const item of targets) {
      if (signal?.aborted) {
        emit({ event: 'error', error: 'Stopped by you.', visitedUrls: visited });
        return { ok: false, error: 'Stopped by you.', visitedUrls: visited };
      }
      step += 1;
      emit({
        event: 'log',
        step,
        url: item.url,
        title: item.title,
        message: `Reading source ${step}/${targets.length}: ${item.title}`,
      });
      try {
        const page = await this.webResearch.browseUrl(item.url);
        const pageTitle = page?.title || item.title || item.url;
        const cleanText = String(page?.content || page?.excerpt || item.snippet || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 1400);
        visited.push({ url: item.url, title: pageTitle });
        if (cleanText.length > 60) {
          extracts.push({ title: pageTitle, url: item.url, excerpt: cleanText });
        }
      } catch {
        if (item.snippet) {
          visited.push({ url: item.url, title: item.title });
          extracts.push({ title: item.title, url: item.url, excerpt: item.snippet });
        }
      }
    }

    let imageSection = '';
    try {
      emit({ event: 'log', message: 'Finding verified reference visuals...' });
      const imgRes = await this.webResearch.findImages(query, 2, true);
      const validImgs = (imgRes?.images || []).filter((i) => i?.viewUrl || i?.url);
      if (validImgs.length > 0) {
        imageSection =
          '\n\n### Verified Visual References\n' +
          validImgs
            .map((img) => `![${img.alt || query}](${img.viewUrl || img.url})`)
            .join('\n\n');
      }
    } catch {}

    const durationSeconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const reportLines: string[] = [
      `## Deep Research Summary: ${query}`,
      '',
    ];

    if (extracts.length === 0) {
      reportLines.push(
        'No readable public web pages could be fetched directly (check internet connectivity or open a source directly in the Edge Browser panel).',
      );
    } else {
      for (const ex of extracts) {
        reportLines.push(`### ${ex.title}`);
        reportLines.push(ex.excerpt);
        reportLines.push(`Source: [${ex.title}](${ex.url})`);
        reportLines.push('');
      }
    }

    const finalResult = `${reportLines.join('\n')}${imageSection}`.trim();
    emit({
      event: 'done',
      status: 'completed',
      finalResult,
      steps: step,
      durationSeconds,
      visitedUrls: visited,
    });

    return {
      ok: true,
      status: 'completed',
      finalResult,
      steps: step,
      durationSeconds,
      visitedUrls: visited,
    };
  }

  async runDeepResearch(
    params: {
      task: string;
      config?: WedocAiConfigDto;
      startUrl?: string;
      maxSteps?: number;
      timeoutSeconds?: number;
      skillsContext?: string;
      history?: Array<{ role: string; content: string }>;
      workMemory?: string;
      visitedUrls?: Array<{ url: string; title?: string }>;
      workspaceContext?: string;
    },
    onEvent?: (ev: BrowserUseStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<BrowserUseRunResult> {
    const engineDir = this.resolveEngineDir();
    const pythonBin = engineDir ? this.resolvePythonBin(engineDir) : null;
    if (!engineDir || !pythonBin) {
      return await this.runNativeZeroSetupResearch(params, onEvent, signal);
    }

    const runnerPath = path.join(engineDir, 'wedoc_browser_runner.py');

    return new Promise((resolve) => {
      const child = spawn(pythonBin, [runnerPath], {
        cwd: engineDir,
        env: {
          ...process.env,
          PYTHONUNBUFFERED: '1',
          ANONYMIZED_TELEMETRY: 'false',
          BROWSER_USE_TELEMETRY: 'false',
          DO_NOT_TRACK: '1',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let stdoutBuf = '';
      let stderrBuf = '';
      let settled = false;
      let emittedTerminal = false;
      let finalPayload: BrowserUseRunResult | null = null;

      const finish = (res: BrowserUseRunResult) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        // Always ensure SSE stream receives a concrete terminal error event (never silent close)
        if (!emittedTerminal && !res.ok) {
          emittedTerminal = true;
          onEvent?.({
            event: 'error',
            error: res.error || 'Deep research stopped unexpectedly.',
            visitedUrls: res.visitedUrls || [],
          });
        }
        resolve(res);
      };

      const onAbort = () => {
        try {
          child.kill('SIGTERM');
          setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch {}
          }, 1500);
        } catch {}
        finish({ ok: false, error: 'Stopped by you.' });
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const parsed = JSON.parse(trimmed) as BrowserUseStreamEvent;
          if (!parsed || typeof parsed.event !== 'string') return;
          if (parsed.event === 'done' || parsed.event === 'error') {
            emittedTerminal = true;
          }
          onEvent?.(parsed);
          if (parsed.event === 'done') {
            finalPayload = {
              ok: Boolean(parsed.ok),
              status: parsed.status,
              finalResult: parsed.finalResult,
              steps: parsed.steps,
              durationSeconds: parsed.durationSeconds,
              visitedUrls: Array.isArray(parsed.visitedUrls) ? parsed.visitedUrls : [],
            };
          } else if (parsed.event === 'error') {
            finalPayload = {
              ok: false,
              error: parsed.error || 'Deep research failed.',
              visitedUrls: Array.isArray(parsed.visitedUrls) ? parsed.visitedUrls : [],
            };
          }
        } catch {
          // Non-JSON line from underlying process — ignore cleanly
        }
      };

      child.stdout.on('data', (chunk) => {
        stdoutBuf += chunk.toString('utf8');
        let idx: number;
        while ((idx = stdoutBuf.indexOf('\n')) !== -1) {
          const line = stdoutBuf.slice(0, idx);
          stdoutBuf = stdoutBuf.slice(idx + 1);
          handleLine(line);
        }
      });

      child.stderr.on('data', (chunk) => {
        stderrBuf = (stderrBuf + chunk.toString('utf8')).slice(-4000);
      });

      child.on('error', (err) => {
        finish({ ok: false, error: `Failed to start deep research engine: ${err.message}` });
      });

      child.on('close', (code) => {
        if (stdoutBuf.trim()) handleLine(stdoutBuf.trim());
        if (finalPayload) {
          finish(finalPayload);
          return;
        }
        finish({
          ok: false,
          error:
            stderrBuf.trim().slice(-320) ||
            `Deep research runner exited with code ${code ?? -1}.`,
        });
      });

      try {
        child.stdin.write(
          JSON.stringify({
            task: params.task,
            config: params.config || {},
            startUrl: params.startUrl || '',
            maxSteps: Math.min(15, params.maxSteps || 12),
            timeoutSeconds: Math.min(300, params.timeoutSeconds || 180),
            skillsContext: params.skillsContext || '',
            history: Array.isArray(params.history) ? params.history.slice(-14) : [],
            workMemory: params.workMemory || '',
            visitedUrls: Array.isArray(params.visitedUrls) ? params.visitedUrls.slice(-20) : [],
            workspaceContext: params.workspaceContext || '',
          }),
        );
        child.stdin.end();
      } catch (err: any) {
        finish({ ok: false, error: `Failed to send research request: ${err?.message}` });
      }
    });
  }

  async captureHeadlessScreenshot(url: string): Promise<{ ok: boolean; image?: string; error?: string }> {
    const engineDir = this.resolveEngineDir();
    const pythonBin = engineDir ? this.resolvePythonBin(engineDir) : null;
    if (!engineDir || !pythonBin) {
      return { ok: false, error: 'Headless browser engine not initialized.' };
    }
    const runnerPath = path.join(engineDir, 'wedoc_browser_runner.py');
    return new Promise((resolve) => {
      const child = spawn(pythonBin, [runnerPath, '--screenshot', url], {
        cwd: engineDir,
        env: { ...process.env, PYTHONUNBUFFERED: '1' },
      });
      let out = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve({ ok: false, error: 'Screenshot capture timed out.' });
      }, 24000);
      child.stdout.on('data', (d) => (out += d.toString()));
      child.on('error', (e) => {
        clearTimeout(timer);
        resolve({ ok: false, error: e.message });
      });
      child.on('close', () => {
        clearTimeout(timer);
        const lines = out.trim().split('\n').filter(Boolean);
        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            const p = JSON.parse(lines[i]);
            if (p.event === 'screenshot') {
              resolve({ ok: Boolean(p.ok), image: p.image, error: p.error });
              return;
            }
          } catch {}
        }
        resolve({ ok: false, error: 'Could not capture webpage screenshot.' });
      });
    });
  }
}
