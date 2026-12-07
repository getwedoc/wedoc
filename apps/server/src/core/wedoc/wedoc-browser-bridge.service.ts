import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

export type BrowserUseAction =
  | 'navigate'
  | 'click'
  | 'type'
  | 'scroll'
  | 'press_key'
  | 'back'
  | 'forward'
  | 'inspect'
  | 'extract'
  | 'screenshot';

export interface BrowserBridgeCommand {
  commandId: string;
  sessionId: string;
  action: BrowserUseAction;
  args: Record<string, any>;
}

export interface BrowserBridgeResult {
  ok: boolean;
  data?: any;
  error?: string;
}

interface PendingCommand {
  resolve: (res: BrowserBridgeResult) => void;
  timer: NodeJS.Timeout;
}

/**
 * Bidirectional RPC bridge between the WeDoc Server AI/MCP Agent Loop
 * and the live Chromium <webview> inside WeDoc Desktop's Benji Browser Panel.
 *
 * Supports:
 * 1. Direct SSE turn dispatch (for in-app WeDoc AI streaming turns)
 * 2. Persistent client listener subscribers (so even external MCP clients like
 *    Claude Code / Gemini CLI / Antigravity can drive the live WeDoc browser!)
 */
@Injectable()
export class WedocBrowserBridgeService {
  private readonly pending = new Map<string, PendingCommand>();
  private readonly liveListeners = new Map<
    string,
    (cmd: BrowserBridgeCommand) => void
  >();

  registerLiveClient(
    clientId: string,
    emit: (cmd: BrowserBridgeCommand) => void,
  ): () => void {
    this.liveListeners.set(clientId, emit);
    return () => {
      this.liveListeners.delete(clientId);
    };
  }

  hasLiveClient(): boolean {
    return this.liveListeners.size > 0;
  }

  async dispatchCommand(
    params: {
      sessionId: string;
      action: BrowserUseAction;
      args?: Record<string, any>;
      emitDirect?: (cmd: BrowserBridgeCommand) => void;
      timeoutMs?: number;
    },
  ): Promise<BrowserBridgeResult> {
    const commandId = `bcmd-${crypto.randomUUID().slice(0, 10)}`;
    const command: BrowserBridgeCommand = {
      commandId,
      sessionId: params.sessionId,
      action: params.action,
      args: params.args || {},
    };

    const timeoutMs = params.timeoutMs ?? 22000;

    return new Promise<BrowserBridgeResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(commandId);
        resolve({
          ok: false,
          error: `Live browser action "${params.action}" timed out after ${Math.round(timeoutMs / 1000)}s.`,
        });
      }, timeoutMs);

      this.pending.set(commandId, { resolve, timer });

      if (params.emitDirect) {
        params.emitDirect(command);
        return;
      }

      // Broadcast to most recent connected live desktop browser listener (for MCP calls)
      const listeners = Array.from(this.liveListeners.values());
      const target = listeners[listeners.length - 1];
      if (!target) {
        clearTimeout(timer);
        this.pending.delete(commandId);
        resolve({
          ok: false,
          error: 'No live WeDoc Desktop Browser panel is currently connected.',
        });
        return;
      }
      target(command);
    });
  }

  resolveCommand(commandId: string, result: BrowserBridgeResult): boolean {
    const entry = this.pending.get(commandId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(commandId);
    entry.resolve(result);
    return true;
  }
}
