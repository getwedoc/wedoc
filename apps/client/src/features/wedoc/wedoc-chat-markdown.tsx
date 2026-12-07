import React, { useState } from "react";
import {
  ActionIcon,
  Box,
  Button,
  Code,
  Group,
  Modal,
  Stack,
  Text,
  Tooltip,
  useComputedColorScheme,
} from "@mantine/core";
import {
  IconCheck,
  IconDownload,
  IconExternalLink,
  IconFileTypePdf,
  IconGlobe,
  IconPhoto,
  IconZoomIn,
} from "@tabler/icons-react";
import { downloadWebFileToWorkspace } from "@/features/wedoc/wedoc-api";

interface WedocChatMarkdownProps {
  content: string;
  onOpenUrlInBrowser?: (url: string, title?: string) => void;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif)(\?.*)?$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov)(\?.*)?$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a)(\?.*)?$/i;
const PDF_EXT_RE = /\.pdf(\?.*)?$/i;

function isSafeRenderUrl(url: string): boolean {
  const u = String(url || "").trim();
  return /^https?:\/\//i.test(u) || u.startsWith("/api/wedoc/media/");
}

function ViewableImageCard({
  src,
  alt,
  onOpenUrlInBrowser,
}: {
  src: string;
  alt: string;
  onOpenUrlInBrowser?: (url: string, title?: string) => void;
}) {
  const colorScheme = useComputedColorScheme("light");
  const isDark = colorScheme === "dark";
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  const handleDownload = async () => {
    if (downloading || src.startsWith("/api/wedoc/media/")) return;
    setDownloading(true);
    try {
      const res = await downloadWebFileToWorkspace({ url: src });
      if (res?.ok) {
        setDownloaded(true);
        setTimeout(() => setDownloaded(false), 2400);
      }
    } finally {
      setDownloading(false);
    }
  };

  if (failed) {
    return (
      <Group
        gap={6}
        px={10}
        py={6}
        style={{
          borderRadius: 10,
          border: isDark ? "1px solid rgba(255,255,255,0.12)" : "1px solid rgba(15,23,42,0.1)",
        }}
      >
        <IconPhoto size={14} />
        <Text size="xs" truncate style={{ flex: 1 }}>
          {alt || src}
        </Text>
        <Button
          size="compact-xs"
          radius="xl"
          variant="default"
          onClick={() => onOpenUrlInBrowser?.(src, alt)}
        >
          Open
        </Button>
      </Group>
    );
  }

  return (
    <>
      <Box
        my={6}
        style={{
          borderRadius: 12,
          overflow: "hidden",
          border: isDark
            ? "1px solid rgba(255,255,255,0.12)"
            : "1px solid rgba(15,23,42,0.1)",
          background: isDark ? "rgba(0,0,0,0.35)" : "rgba(15,23,42,0.03)",
        }}
      >
        <Box
          style={{ position: "relative", cursor: "zoom-in" }}
          onClick={() => setZoomed(true)}
        >
          <img
            src={src}
            alt={alt || "Research visual"}
            loading="lazy"
            onError={() => setFailed(true)}
            style={{
              display: "block",
              width: "100%",
              maxHeight: 240,
              objectFit: "cover",
            }}
          />
        </Box>
        <Group justify="space-between" align="center" px={10} py={6} gap={6} wrap="nowrap">
          <Text size="xs" c="dimmed" truncate style={{ flex: 1 }}>
            {alt || src}
          </Text>
          <Group gap={4} wrap="nowrap">
            <Tooltip label="Zoom image" withArrow>
              <ActionIcon
                size="xs"
                radius="md"
                variant="subtle"
                color="gray"
                onClick={() => setZoomed(true)}
              >
                <IconZoomIn size={13} />
              </ActionIcon>
            </Tooltip>
            {!src.startsWith("/api/wedoc/media/") && (
              <>
                <Tooltip label={downloaded ? "Saved to workspace Downloads" : "Download to workspace"} withArrow>
                  <ActionIcon
                    size="xs"
                    radius="md"
                    variant="subtle"
                    color="gray"
                    loading={downloading}
                    onClick={handleDownload}
                  >
                    {downloaded ? <IconCheck size={13} /> : <IconDownload size={13} />}
                  </ActionIcon>
                </Tooltip>
                <Tooltip label="Open source in Browser" withArrow>
                  <ActionIcon
                    size="xs"
                    radius="md"
                    variant="subtle"
                    color="gray"
                    onClick={() => onOpenUrlInBrowser?.(src, alt)}
                  >
                    <IconGlobe size={13} />
                  </ActionIcon>
                </Tooltip>
              </>
            )}
          </Group>
        </Group>
      </Box>

      <Modal
        opened={zoomed}
        onClose={() => setZoomed(false)}
        title={alt || "Image Preview"}
        size="xl"
        centered
      >
        <img
          src={src}
          alt={alt || "Preview"}
          style={{ width: "100%", maxHeight: "75vh", objectFit: "contain", borderRadius: 10 }}
        />
      </Modal>
    </>
  );
}

function ViewableFileCard({
  url,
  label,
  onOpenUrlInBrowser,
}: {
  url: string;
  label: string;
  onOpenUrlInBrowser?: (url: string, title?: string) => void;
}) {
  const colorScheme = useComputedColorScheme("light");
  const isDark = colorScheme === "dark";
  const [downloading, setDownloading] = useState(false);
  const [savedPath, setSavedPath] = useState("");

  if (VIDEO_EXT_RE.test(url)) {
    return (
      <Box my={6}>
        <video
          src={url}
          controls
          playsInline
          style={{ width: "100%", maxHeight: 240, borderRadius: 10 }}
        />
        <Text size="xs" c="dimmed" mt={2} truncate>
          {label || url}
        </Text>
      </Box>
    );
  }

  if (AUDIO_EXT_RE.test(url)) {
    return (
      <Box my={6}>
        <audio src={url} controls style={{ width: "100%" }} />
        <Text size="xs" c="dimmed" mt={2} truncate>
          {label || url}
        </Text>
      </Box>
    );
  }

  return (
    <Group
      my={5}
      px={10}
      py={7}
      justify="space-between"
      wrap="nowrap"
      gap={8}
      style={{
        borderRadius: 11,
        border: isDark ? "1px solid rgba(255,255,255,0.12)" : "1px solid rgba(15,23,42,0.1)",
        background: isDark ? "rgba(255,255,255,0.04)" : "rgba(15,23,42,0.03)",
      }}
    >
      <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
        <IconFileTypePdf size={15} />
        <Box style={{ minWidth: 0 }}>
          <Text size="xs" fw={600} truncate>
            {label || url}
          </Text>
          {savedPath && (
            <Text size="xs" c="dimmed" truncate>
              Saved to workspace Downloads
            </Text>
          )}
        </Box>
      </Group>
      <Group gap={4} wrap="nowrap">
        <Button
          size="compact-xs"
          radius="xl"
          variant="default"
          onClick={() => onOpenUrlInBrowser?.(url, label)}
        >
          View
        </Button>
        {!url.startsWith("/api/wedoc/media/") && (
          <Button
            size="compact-xs"
            radius="xl"
            variant="filled"
            loading={downloading}
            leftSection={savedPath ? <IconCheck size={11} /> : <IconDownload size={11} />}
            onClick={async () => {
              setDownloading(true);
              try {
                const res = await downloadWebFileToWorkspace({ url });
                if (res?.ok) setSavedPath(res.localPath || res.fileName || "Saved");
              } finally {
                setDownloading(false);
              }
            }}
          >
            {savedPath ? "Saved" : "Save"}
          </Button>
        )}
      </Group>
    </Group>
  );
}

function renderInline(
  text: string,
  onOpenUrlInBrowser?: (url: string, title?: string) => void,
): React.ReactNode[] {
  // Tokenize markdown links [text](url), inline code `code`, bold **text**, and bare https:// URLs
  const tokenRe =
    /(\[[^\]]+\]\((?:https?:\/\/|\/api\/wedoc\/media\/)[^)]+\)|`[^`]+`|\*\*[^*]+\*\*|https?:\/\/[^\s)<>]+)/g;
  const parts = text.split(tokenRe);

  return parts.map((part, idx) => {
    if (!part) return null;

    const mdLink = part.match(/^\[([^\]]+)\]\(((?:https?:\/\/|\/api\/wedoc\/media\/)[^)]+)\)$/);
    if (mdLink) {
      const label = mdLink[1];
      const href = mdLink[2];
      return (
        <a
          key={idx}
          href={href}
          onClick={(e) => {
            if (onOpenUrlInBrowser) {
              e.preventDefault();
              onOpenUrlInBrowser(href, label);
            }
          }}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            color: "inherit",
            textDecoration: "underline",
            textUnderlineOffset: 2,
            fontWeight: 600,
          }}
        >
          {label}
          <IconExternalLink size={10} style={{ marginLeft: 3, verticalAlign: "middle" }} />
        </a>
      );
    }

    if (/^https?:\/\//i.test(part)) {
      const cleanUrl = part.replace(/[.,;:!?]+$/, "");
      const trailing = part.slice(cleanUrl.length);
      return (
        <React.Fragment key={idx}>
          <a
            href={cleanUrl}
            onClick={(e) => {
              if (onOpenUrlInBrowser) {
                e.preventDefault();
                onOpenUrlInBrowser(cleanUrl);
              }
            }}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              color: "inherit",
              textDecoration: "underline",
              textUnderlineOffset: 2,
              wordBreak: "break-all",
            }}
          >
            {cleanUrl}
          </a>
          {trailing}
        </React.Fragment>
      );
    }

    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <Code key={idx} fz="xs">
          {part.slice(1, -1)}
        </Code>
      );
    }

    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function WedocChatMarkdown({
  content,
  onOpenUrlInBrowser,
}: WedocChatMarkdownProps) {
  const lines = String(content || "").split(/\r?\n/);
  const nodes: React.ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.trim().startsWith("```")) {
      if (inCode) {
        nodes.push(
          <Code key={`code-${i}`} block my={6} style={{ overflowX: "auto", fontSize: 12 }}>
            {codeLines.join("\n")}
          </Code>,
        );
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      nodes.push(<Box key={`sp-${i}`} h={5} />);
      continue;
    }

    // Markdown image: ![alt](url)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch && isSafeRenderUrl(imgMatch[2])) {
      nodes.push(
        <ViewableImageCard
          key={`img-${i}`}
          alt={imgMatch[1]}
          src={imgMatch[2]}
          onOpenUrlInBrowser={onOpenUrlInBrowser}
        />,
      );
      continue;
    }

    // Standalone direct image/video/audio/pdf link
    const mediaLinkMatch = trimmed.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (mediaLinkMatch && isSafeRenderUrl(mediaLinkMatch[2])) {
      const mUrl = mediaLinkMatch[2];
      const mLabel = mediaLinkMatch[1];
      if (IMAGE_EXT_RE.test(mUrl)) {
        nodes.push(
          <ViewableImageCard
            key={`limg-${i}`}
            alt={mLabel}
            src={mUrl}
            onOpenUrlInBrowser={onOpenUrlInBrowser}
          />,
        );
        continue;
      }
      if (VIDEO_EXT_RE.test(mUrl) || AUDIO_EXT_RE.test(mUrl) || PDF_EXT_RE.test(mUrl)) {
        nodes.push(
          <ViewableFileCard
            key={`lfile-${i}`}
            url={mUrl}
            label={mLabel}
            onOpenUrlInBrowser={onOpenUrlInBrowser}
          />,
        );
        continue;
      }
    }

    if (/^---+$/.test(trimmed)) {
      nodes.push(
        <Box
          key={`hr-${i}`}
          my={8}
          style={{ height: 1, background: "currentColor", opacity: 0.14 }}
        />,
      );
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      nodes.push(
        <Text
          key={`h-${i}`}
          fw={700}
          size={level === 1 ? "md" : "sm"}
          mt={6}
          mb={2}
          lh={1.35}
        >
          {renderInline(hMatch[2], onOpenUrlInBrowser)}
        </Text>,
      );
      continue;
    }

    const bqMatch = trimmed.match(/^>\s*(.+)$/);
    if (bqMatch) {
      nodes.push(
        <Box
          key={`bq-${i}`}
          pl={10}
          py={2}
          my={3}
          style={{ borderLeft: "2px solid currentColor", opacity: 0.85 }}
        >
          <Text size="xs" lh={1.5}>
            {renderInline(bqMatch[1], onOpenUrlInBrowser)}
          </Text>
        </Box>,
      );
      continue;
    }

    const listMatch = trimmed.match(/^([-*]|\d+\.)\s+(.+)$/);
    if (listMatch) {
      nodes.push(
        <Group key={`li-${i}`} gap={6} align="flex-start" wrap="nowrap" my={2}>
          <Text size="sm" fw={600} lh={1.5} style={{ flexShrink: 0 }}>
            {listMatch[1] === "-" || listMatch[1] === "*" ? "•" : listMatch[1]}
          </Text>
          <Text size="sm" lh={1.5} style={{ flex: 1, wordBreak: "break-word" }}>
            {renderInline(listMatch[2], onOpenUrlInBrowser)}
          </Text>
        </Group>,
      );
      continue;
    }

    nodes.push(
      <Text key={`p-${i}`} size="sm" lh={1.55} style={{ wordBreak: "break-word" }}>
        {renderInline(line, onOpenUrlInBrowser)}
      </Text>,
    );
  }

  if (inCode && codeLines.length > 0) {
    nodes.push(
      <Code key="code-end" block my={6} style={{ overflowX: "auto", fontSize: 12 }}>
        {codeLines.join("\n")}
      </Code>,
    );
  }

  return <Stack gap={2}>{nodes}</Stack>;
}
