import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Resolve the per-OS WeDoc application support / data directory consistently
 * across macOS, Windows (including MSIX AppData virtualization), and Linux.
 */
export function getWedocAppSupportDir(): string {
  const fromEnv =
    process.env.WEDOC_APP_SUPPORT_DIR || process.env.WEDOC_DATA_DIR || '';
  if (fromEnv.trim()) {
    return fromEnv.trim();
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'WeDoc');
  }
  if (process.platform === 'win32') {
    const appData =
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'WeDoc');
  }
  const xdgConfig =
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'WeDoc');
}

/**
 * Resolve the active WeDoc workspace directory if running inside WeDoc Desktop.
 */
export function getActiveWedocWorkspaceDir(): string | null {
  if (process.env.WEDOC_WORKSPACE_DIR?.trim()) {
    return process.env.WEDOC_WORKSPACE_DIR.trim();
  }
  try {
    const cfgPath = path.join(getWedocAppSupportDir(), 'wedoc-runtime.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed?.workspaceDir && typeof parsed.workspaceDir === 'string') {
        return parsed.workspaceDir;
      }
    }
  } catch {}
  return null;
}
