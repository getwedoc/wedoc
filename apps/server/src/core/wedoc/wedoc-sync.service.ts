import { Injectable } from '@nestjs/common';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import {
  getActiveWedocWorkspaceDir,
  getWedocAppSupportDir,
} from './wedoc-paths.util';

export type WedocSyncMode = 'off' | 'folder' | 'git';

export interface WedocSyncConfig {
  mode: WedocSyncMode;
  syncFolderPath: string;
  gitRemoteUrl: string;
  gitBranch: string;
  lastSyncAt: string | null;
  lastSyncOk: boolean | null;
  lastSyncSummary: string;
  lastSyncedPages: number;
}

const DEFAULT_SYNC_CONFIG: WedocSyncConfig = {
  mode: 'off',
  syncFolderPath: '',
  gitRemoteUrl: '',
  gitBranch: 'main',
  lastSyncAt: null,
  lastSyncOk: null,
  lastSyncSummary: '',
  lastSyncedPages: 0,
};

@Injectable()
export class WedocSyncService {
  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  private getWorkspaceRoot(): string {
    return (
      getActiveWedocWorkspaceDir() ||
      path.join(os.homedir(), 'Documents', 'WeDoc Workspaces', 'My WeDoc')
    );
  }

  private getConfigPath(workspaceId: string): string {
    const safeWs =
      String(workspaceId || 'default')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 48) || 'default';
    const wsRoot = getActiveWedocWorkspaceDir();
    const dir = wsRoot
      ? path.join(wsRoot, '.wedoc-data')
      : path.join(getWedocAppSupportDir(), 'sync');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `sync-config-${safeWs}.json`);
  }

  getConfig(workspaceId: string): WedocSyncConfig {
    const cfgPath = this.getConfigPath(workspaceId);
    try {
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        return { ...DEFAULT_SYNC_CONFIG, ...parsed };
      }
    } catch {}
    return { ...DEFAULT_SYNC_CONFIG };
  }

  saveConfig(
    workspaceId: string,
    patch: Partial<WedocSyncConfig>,
  ): WedocSyncConfig {
    const current = this.getConfig(workspaceId);
    const next: WedocSyncConfig = {
      ...current,
      ...patch,
      mode:
        patch.mode === 'folder' || patch.mode === 'git' || patch.mode === 'off'
          ? patch.mode
          : current.mode,
      syncFolderPath: String(
        patch.syncFolderPath !== undefined
          ? patch.syncFolderPath
          : current.syncFolderPath,
      ).trim(),
      gitRemoteUrl: String(
        patch.gitRemoteUrl !== undefined
          ? patch.gitRemoteUrl
          : current.gitRemoteUrl,
      ).trim(),
      gitBranch:
        String(
          patch.gitBranch !== undefined ? patch.gitBranch : current.gitBranch,
        ).trim() || 'main',
    };
    const cfgPath = this.getConfigPath(workspaceId);
    fs.writeFileSync(cfgPath, JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  private sanitizeName(name: string, fallback: string): string {
    const clean = String(name || '')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    return clean || fallback;
  }

  private async exportMarkdownSnapshot(
    workspaceId: string,
    targetPagesDir: string,
  ): Promise<{ pageCount: number; spaceCount: number }> {
    const spaces = await this.db
      .selectFrom('spaces')
      .select(['id', 'name', 'slug'])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .execute();

    const spaceMap = new Map(spaces.map((s) => [s.id, s]));
    const pages = await this.db
      .selectFrom('pages')
      .select(['id', 'slugId', 'title', 'textContent', 'spaceId', 'updatedAt'])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .orderBy('updatedAt', 'desc')
      .limit(2000)
      .execute();

    fs.mkdirSync(targetPagesDir, { recursive: true });
    for (const p of pages) {
      const spaceName = this.sanitizeName(
        spaceMap.get(p.spaceId)?.name || 'General',
        'General',
      );
      const pageFile = `${this.sanitizeName(p.title || 'Untitled', 'Untitled')}-${p.slugId}.md`;
      const spaceDir = path.join(targetPagesDir, spaceName);
      fs.mkdirSync(spaceDir, { recursive: true });
      const frontmatter = [
        '---',
        `title: ${JSON.stringify(p.title || 'Untitled')}`,
        `slugId: ${JSON.stringify(p.slugId)}`,
        `space: ${JSON.stringify(spaceName)}`,
        `updatedAt: ${JSON.stringify(p.updatedAt || new Date().toISOString())}`,
        '---',
        '',
      ].join('\n');
      const body = `${frontmatter}# ${p.title || 'Untitled'}\n\n${p.textContent || ''}\n`;
      fs.writeFileSync(path.join(spaceDir, pageFile), body, 'utf8');
    }

    fs.writeFileSync(
      path.join(targetPagesDir, 'wedoc-sync-manifest.json'),
      JSON.stringify(
        {
          workspaceId,
          host: os.hostname(),
          platform: process.platform,
          pageCount: pages.length,
          spaceCount: spaces.length,
          syncedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    );

    return { pageCount: pages.length, spaceCount: spaces.length };
  }

  private copyDirectorySync(src: string, dst: string): number {
    let copied = 0;
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry === '.git') continue;
      const s = path.join(src, entry);
      const d = path.join(dst, entry);
      const st = fs.statSync(s);
      if (st.isDirectory()) {
        copied += this.copyDirectorySync(s, d);
      } else if (st.isFile()) {
        const dstExists = fs.existsSync(d);
        if (
          !dstExists ||
          fs.statSync(d).mtimeMs < st.mtimeMs ||
          fs.statSync(d).size !== st.size
        ) {
          fs.copyFileSync(s, d);
          copied += 1;
        }
      }
    }
    return copied;
  }

  private runGit(args: string[], cwd: string): string {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 30000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  async runSync(workspaceId: string): Promise<{
    ok: boolean;
    config: WedocSyncConfig;
    summary: string;
    error?: string;
  }> {
    const cfg = this.getConfig(workspaceId);
    const wsRoot = this.getWorkspaceRoot();
    const localPagesDir = path.join(wsRoot, 'Pages');

    try {
      const snap = await this.exportMarkdownSnapshot(workspaceId, localPagesDir);

      if (cfg.mode === 'off') {
        const summary = `Mirrored ${snap.pageCount} page(s) across ${snap.spaceCount} space(s) to local Pages folder.`;
        const updated = this.saveConfig(workspaceId, {
          lastSyncAt: new Date().toISOString(),
          lastSyncOk: true,
          lastSyncSummary: summary,
          lastSyncedPages: snap.pageCount,
        });
        return { ok: true, config: updated, summary };
      }

      if (cfg.mode === 'folder') {
        if (!cfg.syncFolderPath) {
          throw new Error('Select a sync folder (iCloud Drive, OneDrive, Dropbox, or local drive) first.');
        }
        const remotePagesDir = path.join(cfg.syncFolderPath, 'Pages');
        fs.mkdirSync(remotePagesDir, { recursive: true });
        const pushedCount = this.copyDirectorySync(localPagesDir, remotePagesDir);

        // Pull back any newer Markdown files written from another device into a conflict-safe folder
        let pulledCount = 0;
        const incomingDir = path.join(wsRoot, 'Synced-Incoming');
        const pullNewer = (remDir: string, relBase = '') => {
          for (const entry of fs.readdirSync(remDir)) {
            if (entry === '.git' || entry === 'wedoc-sync-manifest.json') continue;
            const remFull = path.join(remDir, entry);
            const st = fs.statSync(remFull);
            if (st.isDirectory()) {
              pullNewer(remFull, path.join(relBase, entry));
            } else if (st.isFile() && entry.endsWith('.md')) {
              const localEquivalent = path.join(localPagesDir, relBase, entry);
              if (!fs.existsSync(localEquivalent)) {
                const target = path.join(incomingDir, relBase, entry);
                fs.mkdirSync(path.dirname(target), { recursive: true });
                fs.copyFileSync(remFull, target);
                pulledCount += 1;
              }
            }
          }
        };
        pullNewer(remotePagesDir);

        const summary = `Folder sync complete: ${snap.pageCount} page(s) exported (${pushedCount} updated in sync folder, ${pulledCount} new from other devices).`;
        const updated = this.saveConfig(workspaceId, {
          lastSyncAt: new Date().toISOString(),
          lastSyncOk: true,
          lastSyncSummary: summary,
          lastSyncedPages: snap.pageCount,
        });
        return { ok: true, config: updated, summary };
      }

      // Git Remote Sync mode
      try {
        this.runGit(['--version'], localPagesDir);
      } catch {
        throw new Error('Git is not installed on this device. Install Git or switch to Folder Sync.');
      }

      const branch = cfg.gitBranch || 'main';
      if (!fs.existsSync(path.join(localPagesDir, '.git'))) {
        this.runGit(['init', '-b', branch], localPagesDir);
        try {
          this.runGit(['config', 'user.name'], localPagesDir);
        } catch {
          this.runGit(['config', 'user.name', 'WeDoc Sync'], localPagesDir);
          this.runGit(['config', 'user.email', 'sync@wedoc.local'], localPagesDir);
        }
      }

      if (cfg.gitRemoteUrl) {
        try {
          const existing = this.runGit(['remote', 'get-url', 'origin'], localPagesDir);
          if (existing !== cfg.gitRemoteUrl) {
            this.runGit(['remote', 'set-url', 'origin', cfg.gitRemoteUrl], localPagesDir);
          }
        } catch {
          this.runGit(['remote', 'add', 'origin', cfg.gitRemoteUrl], localPagesDir);
        }
      }

      this.runGit(['add', '-A'], localPagesDir);
      const statusOut = this.runGit(['status', '--porcelain'], localPagesDir);
      let committed = false;
      if (statusOut) {
        this.runGit(
          ['commit', '-m', `WeDoc sync (${snap.pageCount} pages) — ${new Date().toISOString()}`],
          localPagesDir,
        );
        committed = true;
      }

      let remoteNote = 'local Git snapshot saved (no remote URL configured)';
      if (cfg.gitRemoteUrl) {
        try {
          this.runGit(['pull', '--rebase', 'origin', branch], localPagesDir);
        } catch {}
        try {
          this.runGit(['push', '-u', 'origin', branch], localPagesDir);
          remoteNote = `pushed to origin/${branch}`;
        } catch (pushErr: any) {
          remoteNote = `committed locally; remote push note: ${String(pushErr?.message || 'offline or auth needed').slice(0, 140)}`;
        }
      }

      const summary = `Git sync (${snap.pageCount} pages): ${committed ? 'new snapshot committed' : 'no changes'}, ${remoteNote}.`;
      const updated = this.saveConfig(workspaceId, {
        lastSyncAt: new Date().toISOString(),
        lastSyncOk: true,
        lastSyncSummary: summary,
        lastSyncedPages: snap.pageCount,
      });
      return { ok: true, config: updated, summary };
    } catch (err: any) {
      const msg = err?.message || 'Workspace sync failed.';
      const updated = this.saveConfig(workspaceId, {
        lastSyncAt: new Date().toISOString(),
        lastSyncOk: false,
        lastSyncSummary: msg,
      });
      return { ok: false, config: updated, summary: msg, error: msg };
    }
  }
}
