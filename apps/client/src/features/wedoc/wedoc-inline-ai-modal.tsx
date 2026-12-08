import React, { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Modal,
  ScrollArea,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  useComputedColorScheme,
} from "@mantine/core";
import {
  IconCheck,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconX,
} from "@tabler/icons-react";
import { useAtomValue } from "jotai";
import { pageEditorBindingAtom } from "@/features/editor/atoms/editor-atoms";
import { loadAiConfig, sendWedocAiChat } from "@/features/wedoc/wedoc-api";

interface WedocInlineAiModalProps {
  opened: boolean;
  onClose: () => void;
}

type DiffLine = {
  kind: "same" | "add" | "remove";
  text: string;
};

const QUICK_PROMPTS = [
  { label: "Improve Clarity", prompt: "Rewrite the text to be clearer, sharper, and easier to read while preserving all facts and technical accuracy." },
  { label: "Fix Grammar", prompt: "Fix grammar, spelling, and punctuation while keeping the original voice and structure." },
  { label: "Summarize", prompt: "Summarize the content concisely into key takeaways." },
  { label: "Expand Detail", prompt: "Expand this text with concrete structure, helpful detail, and clear transitions." },
  { label: "Technical Spec", prompt: "Rewrite into a crisp engineering specification with clear headings and bullet points." },
  { label: "Bullet Points", prompt: "Convert this content into clean, scannable bullet points." },
];

/**
 * Lightweight line-level LCS diff so users see exact Before vs After additions/removals
 * before accepting AI edits into their document.
 */
function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const a = beforeText ? beforeText.split(/\r?\n/) : [];
  const b = afterText ? afterText.split(/\r?\n/) : [];
  if (a.length === 0) return b.map((text) => ({ kind: "add", text }));
  if (b.length === 0) return a.map((text) => ({ kind: "remove", text }));

  // Cap matrix size for huge selections to stay instant
  if (a.length * b.length > 40000) {
    return [
      ...a.map((text) => ({ kind: "remove" as const, text })),
      ...b.map((text) => ({ kind: "add" as const, text })),
    ];
  }

  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "remove", text: a[i] });
      i++;
    } else {
      out.push({ kind: "add", text: b[j] });
      j++;
    }
  }
  while (i < m) out.push({ kind: "remove", text: a[i++] });
  while (j < n) out.push({ kind: "add", text: b[j++] });
  return out;
}

function markdownToSimpleHtml(md: string): string {
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  const html: string[] = [];
  let inList = false;

  const formatInline = (raw: string) =>
    raw
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.+?)\*/g, "<em>$1</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (inList) {
        html.push("</ul>");
        inList = false;
      }
      continue;
    }
    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      if (inList) {
        html.push("</ul>");
        inList = false;
      }
      const lvl = hMatch[1].length;
      html.push(`<h${lvl}>${formatInline(hMatch[2])}</h${lvl}>`);
      continue;
    }
    const liMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (liMatch) {
      if (!inList) {
        html.push("<ul>");
        inList = true;
      }
      html.push(`<li>${formatInline(liMatch[1])}</li>`);
      continue;
    }
    if (inList) {
      html.push("</ul>");
      inList = false;
    }
    html.push(`<p>${formatInline(trimmed)}</p>`);
  }
  if (inList) html.push("</ul>");
  return html.join("");
}

export function WedocInlineAiModal({ opened, onClose }: WedocInlineAiModalProps) {
  const colorScheme = useComputedColorScheme("dark");
  const isDark = colorScheme === "dark";
  const binding = useAtomValue(pageEditorBindingAtom);

  const [instruction, setInstruction] = useState("");
  const [originalText, setOriginalText] = useState("");
  const [selectionRange, setSelectionRange] = useState<{ from: number; to: number } | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [proposedText, setProposedText] = useState("");
  const [viewMode, setViewMode] = useState<"diff" | "preview">("diff");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!opened) return;
    setError("");
    setProposedText("");
    const ed = binding?.editor;
    if (!ed) {
      setOriginalText("");
      setSelectionRange(null);
      setHasSelection(false);
      return;
    }
    const { from, to } = ed.state.selection;
    if (to > from) {
      const sel = ed.state.doc.textBetween(from, to, "\n").trim();
      setOriginalText(sel);
      setSelectionRange({ from, to });
      setHasSelection(Boolean(sel));
    } else {
      const docSnippet = ed.state.doc.textBetween(0, Math.min(ed.state.doc.content.size, 3000), "\n").trim();
      setOriginalText(docSnippet);
      setSelectionRange({ from, to });
      setHasSelection(false);
    }
  }, [opened, binding]);

  const diffLines = useMemo(
    () => computeLineDiff(hasSelection ? originalText : "", proposedText),
    [hasSelection, originalText, proposedText],
  );

  const diffStats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const d of diffLines) {
      if (d.kind === "add") added += 1;
      else if (d.kind === "remove") removed += 1;
    }
    return { added, removed };
  }, [diffLines]);

  const runPrompt = async (promptOverride?: string) => {
    const activePrompt = String(promptOverride ?? instruction).trim();
    if (!activePrompt || loading) return;
    if (promptOverride) setInstruction(promptOverride);

    setLoading(true);
    setError("");
    try {
      const cfg = loadAiConfig();
      const contextBlock = originalText
        ? hasSelection
          ? `SELECTED TEXT TO EDIT:\n"""\n${originalText}\n"""\n\nINSTRUCTION: ${activePrompt}\n\nReturn ONLY the rewritten text in clean Markdown with zero preamble, zero explanation, and zero outer code fences.`
          : `CURRENT PAGE CONTEXT:\n"""\n${originalText.slice(0, 2000)}\n"""\n\nINSTRUCTION: Write new content to insert at the cursor: ${activePrompt}\n\nReturn ONLY the ready-to-insert Markdown content with zero preamble and zero outer code fences.`
        : `INSTRUCTION: Write clean Markdown content for a documentation page: ${activePrompt}\n\nReturn ONLY the ready-to-insert Markdown content with zero preamble and zero outer code fences.`;

      const res = await sendWedocAiChat({
        prompt: contextBlock,
        activePageSlug: binding?.pageId,
        history: [],
        useWorkspaceRag: false,
        allowBrowser: false,
        enableTools: false,
        config: cfg,
      });

      if (!res?.ok || !res.reply) {
        setError(res?.error || "WeDoc AI did not return a suggestion. Check your AI provider settings.");
        return;
      }
      const cleaned = String(res.reply)
        .trim()
        .replace(/^```(?:markdown|md)?\s*\n/i, "")
        .replace(/\n```\s*$/i, "")
        .trim();
      setProposedText(cleaned);
    } catch (err: any) {
      setError(err?.message || "Inline AI request failed.");
    } finally {
      setLoading(false);
    }
  };

  const applyToEditor = (mode: "replace" | "insert-below") => {
    const ed = binding?.editor;
    if (!ed || !binding?.editable || !proposedText) return;
    const html = markdownToSimpleHtml(proposedText);
    if (mode === "replace" && hasSelection && selectionRange) {
      ed.chain().focus().deleteRange(selectionRange).insertContent(html).run();
    } else if (selectionRange) {
      ed.chain().focus().setTextSelection(selectionRange.to).insertContent(html).run();
    } else {
      ed.chain().focus().insertContent(html).run();
    }
    onClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      radius="md"
      title={
        <Group gap={8}>
          <IconSparkles size={16} stroke={2} />
          <Text fw={700} size="sm">
            Inline AI Editor
          </Text>
          <Badge size="xs" variant="outline">
            {hasSelection ? "Edit Selection" : "Insert at Cursor"}
          </Badge>
        </Group>
      }
    >
      <Stack gap="sm">
        {!binding?.editor || !binding?.editable ? (
          <Text size="sm" c="dimmed">
            Open an editable WeDoc page first, then press Cmd+J / Ctrl+J or type /ai inside the page to edit or generate content with live diff review.
          </Text>
        ) : (
          <>
            <Group gap={6} wrap="wrap">
              {QUICK_PROMPTS.map((qp) => (
                <Button
                  key={qp.label}
                  size="compact-xs"
                  variant="default"
                  disabled={loading}
                  onClick={() => runPrompt(qp.prompt)}
                >
                  {qp.label}
                </Button>
              ))}
            </Group>

            <Textarea
              label="Instruction"
              placeholder={
                hasSelection
                  ? "Describe how to rewrite or refine the selected text... (Cmd/Ctrl+Enter to run)"
                  : "Describe what to draft and insert at your cursor... (Cmd/Ctrl+Enter to run)"
              }
              minRows={2}
              maxRows={5}
              autosize
              value={instruction}
              onChange={(e) => setInstruction(e.currentTarget.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  runPrompt();
                }
              }}
            />

            <Group justify="space-between" align="center">
              <Text size="xs" c="dimmed">
                {hasSelection
                  ? `Selected ${originalText.length} characters`
                  : "Will insert at current cursor position"}
              </Text>
              <Button
                size="xs"
                leftSection={loading ? <Loader size={12} color="currentColor" /> : <IconSparkles size={14} />}
                disabled={loading || !instruction.trim()}
                onClick={() => runPrompt()}
              >
                {loading ? "Generating..." : proposedText ? "Regenerate" : "Generate Diff"}
              </Button>
            </Group>

            {error && (
              <Box
                p="xs"
                style={{
                  borderRadius: 8,
                  border: "1px solid rgba(239,68,68,0.45)",
                  background: isDark ? "rgba(239,68,68,0.12)" : "rgba(239,68,68,0.08)",
                }}
              >
                <Text size="xs" c="red">
                  {error}
                </Text>
              </Box>
            )}

            {proposedText && (
              <Stack gap={8}>
                <Group justify="space-between" align="center">
                  <Group gap={8}>
                    <Text size="xs" fw={650}>
                      Review Changes
                    </Text>
                    <Badge size="xs" variant="light" color="teal">
                      +{diffStats.added}
                    </Badge>
                    {diffStats.removed > 0 && (
                      <Badge size="xs" variant="light" color="red">
                        -{diffStats.removed}
                      </Badge>
                    )}
                  </Group>
                  <SegmentedControl
                    size="xs"
                    value={viewMode}
                    onChange={(v) => setViewMode(v as "diff" | "preview")}
                    data={[
                      { label: "Diff View", value: "diff" },
                      { label: "Clean Result", value: "preview" },
                    ]}
                  />
                </Group>

                <ScrollArea.Autosize
                  mah={300}
                  style={{
                    borderRadius: 8,
                    border: `1px solid ${isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.12)"}`,
                    background: isDark ? "#08080a" : "#fafafa",
                  }}
                >
                  {viewMode === "diff" ? (
                    <Box p="xs" style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5, lineHeight: 1.55 }}>
                      {diffLines.map((line, idx) => {
                        const bg =
                          line.kind === "add"
                            ? isDark
                              ? "rgba(16, 185, 129, 0.16)"
                              : "rgba(16, 185, 129, 0.14)"
                            : line.kind === "remove"
                              ? isDark
                                ? "rgba(239, 68, 68, 0.16)"
                                : "rgba(239, 68, 68, 0.12)"
                              : "transparent";
                        const prefix = line.kind === "add" ? "+ " : line.kind === "remove" ? "- " : "  ";
                        return (
                          <Box
                            key={idx}
                            px={6}
                            py={1}
                            style={{
                              background: bg,
                              textDecoration: line.kind === "remove" ? "line-through" : "none",
                              opacity: line.kind === "remove" ? 0.78 : 1,
                              whiteSpace: "pre-wrap",
                              wordBreak: "break-word",
                            }}
                          >
                            {prefix}
                            {line.text || " "}
                          </Box>
                        );
                      })}
                    </Box>
                  ) : (
                    <Box p="sm" style={{ whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.6 }}>
                      {proposedText}
                    </Box>
                  )}
                </ScrollArea.Autosize>

                <Group justify="space-between" pt={4}>
                  <Group gap="xs">
                    <Button
                      size="xs"
                      variant="subtle"
                      leftSection={<IconX size={14} />}
                      onClick={onClose}
                    >
                      Discard
                    </Button>
                    <Button
                      size="xs"
                      variant="default"
                      leftSection={<IconRefresh size={14} />}
                      disabled={loading}
                      onClick={() => runPrompt()}
                    >
                      Retry
                    </Button>
                  </Group>
                  <Group gap="xs">
                    <Button
                      size="xs"
                      variant="default"
                      leftSection={<IconPlus size={14} />}
                      onClick={() => applyToEditor("insert-below")}
                    >
                      Insert Below
                    </Button>
                    {hasSelection && (
                      <Button
                        size="xs"
                        leftSection={<IconCheck size={14} />}
                        onClick={() => applyToEditor("replace")}
                      >
                        Accept &amp; Replace
                      </Button>
                    )}
                  </Group>
                </Group>
              </Stack>
            )}
          </>
        )}
      </Stack>
    </Modal>
  );
}
