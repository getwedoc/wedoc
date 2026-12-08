/**
 * Cross-platform helper for OS-native shortcuts, folder labels, and MCP server paths
 * across macOS, Windows, and Linux.
 */

export type WedocOsPlatform = "darwin" | "win32" | "linux";

export function detectClientPlatform(): WedocOsPlatform {
  if (typeof navigator === "undefined") return "darwin";
  const ua = `${navigator.userAgent || ""} ${(navigator as any).platform || ""}`.toLowerCase();
  if (ua.includes("win")) return "win32";
  if (ua.includes("linux") && !ua.includes("android")) return "linux";
  return "darwin";
}

export function getDefaultMcpServerPath(platform?: string): string {
  const p = platform || detectClientPlatform();
  if (p === "win32") {
    return "%APPDATA%\\WeDoc\\mcp-server.js";
  }
  if (p === "linux") {
    return "~/.config/WeDoc/mcp-server.js";
  }
  return "~/Library/Application Support/WeDoc/mcp-server.js";
}

export function buildMcpSnippets(exactPath?: string, platform?: string) {
  const p = platform || detectClientPlatform();
  const rawPath = (exactPath || "").trim() || getDefaultMcpServerPath(p);
  const quotedPath = rawPath.includes(" ") ? `"${rawPath}"` : rawPath;

  const claudeCliCommand =
    p === "win32"
      ? `claude mcp add wedoc -- node ${quotedPath}`
      : `claude mcp add wedoc -- node ${rawPath.replace(/ /g, "\\ ")}`;

  const geminiCliCommand =
    p === "win32"
      ? `gemini mcp add wedoc node ${quotedPath}`
      : `gemini mcp add wedoc node ${rawPath.replace(/ /g, "\\ ")}`;

  const mcpJson = JSON.stringify(
    {
      mcpServers: {
        wedoc: {
          command: "node",
          args: [rawPath],
        },
      },
    },
    null,
    2,
  );

  return {
    platform: p,
    mcpPath: rawPath,
    claudeCliCommand,
    geminiCliCommand,
    mcpJson,
  };
}
