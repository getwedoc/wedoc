import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface WedocChatWorkItem {
  id: string;
  timestamp: string;
  kind:
    | 'research'
    | 'page_created'
    | 'page_updated'
    | 'space_created'
    | 'screenshot'
    | 'download'
    | 'workspace'
    | 'tool';
  summary: string;
  url?: string;
  navigateTo?: string;
}

export interface WedocChatSessionDto {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    role: 'user' | 'assistant' | 'error';
    content: string;
    sources?: Array<{ id: string; title: string; slugId: string; spaceSlug: string }>;
    actions?: Array<Record<string, any>>;
    visitedUrls?: Array<{ url: string; title: string; excerpt?: string }>;
  }>;
  workHistory?: WedocChatWorkItem[];
  visitedUrls?: Array<{ url: string; title: string }>;
}

@Injectable()
export class WedocChatsService {
  private resolveChatsFilePath(workspaceId: string): string {
    const safeWs = String(workspaceId || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'default';

    // Prefer active local desktop workspace .wedoc-data folder so every workspace owns its own chat & work history!
    try {
      const runtimeCfgPath = path.join(
        os.homedir(),
        'Library',
        'Application Support',
        'WeDoc',
        'wedoc-runtime.json',
      );
      if (fs.existsSync(runtimeCfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(runtimeCfgPath, 'utf8'));
        if (parsed?.workspaceDir) {
          const dataDir = path.join(parsed.workspaceDir, '.wedoc-data');
          fs.mkdirSync(dataDir, { recursive: true });
          return path.join(dataDir, `ai-chats-${safeWs}.json`);
        }
      }
    } catch {}

    const supportDir =
      process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support', 'WeDoc', 'chats')
        : path.join(os.homedir(), '.wedoc', 'chats');
    try {
      fs.mkdirSync(supportDir, { recursive: true });
      return path.join(supportDir, `ai-chats-${safeWs}.json`);
    } catch {
      return path.join(os.tmpdir(), `wedoc-ai-chats-${safeWs}.json`);
    }
  }

  private readAll(workspaceId: string): WedocChatSessionDto[] {
    const filePath = this.resolveChatsFilePath(workspaceId);
    try {
      if (!fs.existsSync(filePath)) return [];
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  private writeAll(workspaceId: string, sessions: WedocChatSessionDto[]): void {
    const filePath = this.resolveChatsFilePath(workspaceId);
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const trimmed = sessions
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
        .slice(0, 60);
      fs.writeFileSync(filePath, JSON.stringify(trimmed, null, 2), 'utf8');
    } catch {}
  }

  listSessions(workspaceId: string): WedocChatSessionDto[] {
    return this.readAll(workspaceId).sort((a, b) =>
      String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')),
    );
  }

  saveSession(workspaceId: string, session: WedocChatSessionDto): WedocChatSessionDto[] {
    if (!session || !session.id) return this.listSessions(workspaceId);
    const sessions = this.readAll(workspaceId);
    const now = new Date().toISOString();
    const clean: WedocChatSessionDto = {
      id: String(session.id),
      title: String(session.title || 'New Chat').trim().slice(0, 120),
      createdAt: session.createdAt || now,
      updatedAt: now,
      messages: Array.isArray(session.messages) ? session.messages.slice(-120) : [],
      workHistory: Array.isArray(session.workHistory) ? session.workHistory.slice(-100) : [],
      visitedUrls: Array.isArray(session.visitedUrls) ? session.visitedUrls.slice(-30) : [],
    };
    const idx = sessions.findIndex((s) => s.id === clean.id);
    if (idx >= 0) sessions[idx] = clean;
    else sessions.unshift(clean);
    this.writeAll(workspaceId, sessions);
    return this.listSessions(workspaceId);
  }

  deleteSession(workspaceId: string, id: string): WedocChatSessionDto[] {
    const next = this.readAll(workspaceId).filter((s) => s.id !== id);
    this.writeAll(workspaceId, next);
    return next;
  }
}
