import React, { useEffect, useState } from "react";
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
  IconCrop,
  IconDownload,
  IconExternalLink,
  IconFilePlus,
  IconFileTypePdf,
  IconGlobe,
  IconPhoto,
  IconRefresh,
  IconZoomIn,
} from "@tabler/icons-react";
import { downloadWebFileToWorkspace } from "@/features/wedoc/wedoc-api";

interface WedocChatMarkdownProps {
  content: string;
  onOpenUrlInBrowser?: (url: string, title?: string) => void;
  onInsertImageToPage?: (img: { src: string; alt: string; sourceHref?: string }) => Promise<void> | void;
  onCropImage?: (img: { src: string; alt: string; sourceHref?: string }) => void;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif|bmp|svg)(\?.*|#.*)?$/i;
const IMAGE_HOST_HINT_RE =
  /^https?:\/\/(?:upload\.wikimedia\.org|images\.unsplash\.com|images\.pexels\.com|i\.imgur\.com|cdn\.pixabay\.com)\//i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov)(\?.*)?$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a)(\?.*)?$/i;
const PDF_EXT_RE = /\.pdf(\?.*)?$/i;

function isSafeRenderUrl(url: string): boolean {
  const u = String(url || "").trim();
  return (
    /^https?:\/\//i.test(u) ||
    u.startsWith("/api/wedoc/media/") ||
    u.startsWith("/api/wedoc/image-proxy?")
  );
}

function isLikelyImageUrl(url: string): boolean {
  const u = String(url || "").trim();
  return (
    IMAGE_EXT_RE.test(u) ||
    IMAGE_HOST_HINT_RE.test(u) ||
    u.startsWith("/api/wedoc/image-proxy?")
  );
}

/**
 * Extract markdown images `![alt](url)` or linked images `[![alt](url)](href)`
 * even when URLs contain balanced parentheses (e.g. Wikipedia/Wikimedia filenames)
 * or optional markdown titles like `![alt](https://... "title")`.
 */
function extractMarkdownImagesFromLine(
  line: string,
): { images: Array<{ alt: string; src: string; sourceHref?: string }>; remainder: string } {
  const images: Array<{ alt: string; src: string; sourceHref?: string }> = [];
  let out = "";
  let i = 0;

  const parseParenTarget = (startParenIdx: number): { target: string; endIdx: number } | null => {
    if (line[startParenIdx] !== "(") return null;
    let depth = 0;
    let j = startParenIdx;
    while (j < line.length) {
      const ch = line[j];
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) {
          let raw = line.slice(startParenIdx + 1, j).trim();
          // Strip optional markdown title: `https://... "title"` or `<https://...>`
          if (raw.startsWith("<") && raw.includes(">")) {
            raw = raw.slice(1, raw.indexOf(">")).trim();
          } else {
            const titleSplit = raw.match(/^(\S+)\s+["'(].*$/);
            if (titleSplit) raw = titleSplit[1];
          }
          return { target: raw, endIdx: j };
        }
      }
      j += 1;
    }
    return null;
  };

  while (i < line.length) {
    // Check linked image: [![alt](imgUrl)](linkUrl)
    if (line[i] === "[" && line[i + 1] === "!" && line[i + 2] === "[") {
      const altClose = line.indexOf("]", i + 3);
      if (altClose !== -1 && line[altClose + 1] === "(") {
        const imgParsed = parseParenTarget(altClose + 1);
        if (imgParsed && line[imgParsed.endIdx + 1] === "]" && line[imgParsed.endIdx + 2] === "(") {
          const linkParsed = parseParenTarget(imgParsed.endIdx + 2);
          if (linkParsed && isSafeRenderUrl(imgParsed.target)) {
            images.push({
              alt: line.slice(i + 3, altClose).trim(),
              src: imgParsed.target,
              sourceHref: isSafeRenderUrl(linkParsed.target) ? linkParsed.target : undefined,
            });
            i = linkParsed.endIdx + 1;
            continue;
          }
        }
      }
    }

    // Check regular markdown image: ![alt](imgUrl)
    if (line[i] === "!" && line[i + 1] === "[") {
      const altClose = line.indexOf("]", i + 2);
      if (altClose !== -1 && line[altClose + 1] === "(") {
        const imgParsed = parseParenTarget(altClose + 1);
        if (imgParsed && isSafeRenderUrl(imgParsed.target)) {
          images.push({
            alt: line.slice(i + 2, altClose).trim(),
            src: imgParsed.target,
          });
          i = imgParsed.endIdx + 1;
          continue;
        }
      }
    }

    out += line[i];
    i += 1;
  }

  return { images, remainder: out.trim() };
}

function ViewableImageCard({
  src,
  alt,
  sourceHref,
  onOpenUrlInBrowser,
  onInsertImageToPage,
  onCropImage,
}: {
  src: string;
  alt: string;
  sourceHref?: string;
  onOpenUrlInBrowser?: (url: string, title?: string) => void;
  onInsertImageToPage?: (img: { src: string; alt: string; sourceHref?: string }) => Promise<void> | void;
  onCropImage?: (img: { src: string; alt: string; sourceHref?: string }) => void;
}) {
  const colorScheme = useComputedColorScheme("light");
  const isDark = colorScheme === "dark";
  const [zoomed, setZoomed] = useState(false);
  const isExternalHttp = /^https?:\/\//i.test(src);
  // Route external URLs through WeDoc's SSRF-safe server image proxy by default so hotlink/CORS/Referer blocks never break chat images
  const [useDirectFallback, setUseDirectFallback] = useState(false);
  const [failed, setFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [inserting, setInserting] = useState(false);
  const [inserted, setInserted] = useState(false);

  useEffect(() => {
    setUseDirectFallback(false);
    setFailed(false);
  }, [src]);

  const displaySrc =
    isExternalHttp && !useDirectFallback
      ? `/api/wedoc/image-proxy?url=${encodeURIComponent(src)}`
      : src;
  const openTarget = sourceHref || src;

  const handleImageError = () => {
    if (isExternalHttp && !useDirectFallback) {
      setUseDirectFallback(true);
      return;
    }
    setFailed(true);
  };

  const handleInsert = async () => {
    if (!onInsertImageToPage || inserting) return;
    setInserting(true);
    try {
      await onInsertImageToPage({ src, alt, sourceHref });
      setInserted(true);
      setTimeout(() => setInserted(false), 2400);
    } finally {
      setInserting(false);
    }
  };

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
        my={4}
        style={{
          borderRadius: 10,
          border: isDark ? "1px solid rgba(255,255,255,0.12)" : "1px solid rgba(15,23,42,0.1)",
        }}
      >
        <IconPhoto size={14} />
        <Text size="xs" truncate style={{ flex: 1 }}>
          {alt || src}
        </Text>
        <ActionIcon
          size="xs"
          radius="md"
          variant="subtle"
          color="gray"
          onClick={() => {
            setFailed(false);
            setUseDirectFallback(false);
          }}
          aria-label="Retry loading image"
        >
          <IconRefresh size={12} />
        </ActionIcon>
        <Button
          size="compact-xs"
          radius="xl"
          variant="default"
          onClick={() => onOpenUrlInBrowser?.(openTarget, alt)}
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
            src={displaySrc}
            alt={alt || "Research visual"}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={handleImageError}
            style={{
              display: "block",
              width: "100%",
              maxHeight: 260,
              objectFit: "cover",
            }}
          />
        </Box>
        <Group justify="space-between" align="center" px={10} py={6} gap={6} wrap="nowrap">
          <Text size="xs" c="dimmed" truncate style={{ flex: 1 }}>
            {alt || openTarget}
          </Text>
          <Group gap={4} wrap="nowrap">
            {onCropImage && (
              <Tooltip label="Crop & fit image to WeDoc page" withArrow>
                <ActionIcon
                  size="xs"
                  radius="md"
                  variant="subtle"
                  color={isDark ? "gray" : "dark"}
                  onClick={() => onCropImage({ src, alt, sourceHref })}
                  aria-label="Crop and fit image"
                >
                  <IconCrop size={13} />
                </ActionIcon>
              </Tooltip>
            )}
            {onInsertImageToPage && (
              <Tooltip label={inserted ? "Inserted into page" : "Insert image into active WeDoc page"} withArrow>
                <ActionIcon
                  size="xs"
                  radius="md"
                  variant={inserted ? "filled" : "subtle"}
                  color={inserted ? "teal" : isDark ? "gray" : "dark"}
                  loading={inserting}
                  onClick={handleInsert}
                  aria-label="Insert image into WeDoc page"
                >
                  {inserted ? <IconCheck size={13} /> : <IconFilePlus size={13} />}
                </ActionIcon>
              </Tooltip>
            )}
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
                    onClick={() => onOpenUrlInBrowser?.(openTarget, alt)}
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
          src={displaySrc}
          alt={alt || "Preview"}
          referrerPolicy="no-referrer"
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
  onInsertImageToPage,
  onCropImage,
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

    // Extract raw HTML <img src="..." alt="..."> tags cleanly
    if (trimmed.includes("<img")) {
      const htmlImgRe = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
      const htmlImgs: Array<{ src: string; alt: string }> = [];
      let hm: RegExpExecArray | null;
      while ((hm = htmlImgRe.exec(trimmed)) !== null) {
        if (isSafeRenderUrl(hm[1])) {
          const altM = hm[0].match(/\balt=["']([^"']*)["']/i);
          htmlImgs.push({ src: hm[1], alt: altM ? altM[1] : "" });
        }
      }
      if (htmlImgs.length > 0) {
        htmlImgs.forEach((im, j) => {
          nodes.push(
            <ViewableImageCard
              key={`himg-${i}-${j}`}
              alt={im.alt}
              src={im.src}
              onOpenUrlInBrowser={onOpenUrlInBrowser}
              onInsertImageToPage={onInsertImageToPage}
              onCropImage={onCropImage}
            />,
          );
        });
        continue;
      }
    }

    // Extract markdown images anywhere on the line (handles Wikimedia parentheses, titles, linked images, bullets)
    if (trimmed.includes("![")) {
      const { images, remainder } = extractMarkdownImagesFromLine(trimmed);
      if (images.length > 0) {
        const cleanedRemainder = remainder.replace(/^([-*]|\d+\.|>)\s*/, "").trim();
        if (cleanedRemainder) {
          nodes.push(
            <Text key={`pt-${i}`} size="sm" lh={1.55} style={{ wordBreak: "break-word" }}>
              {renderInline(cleanedRemainder, onOpenUrlInBrowser)}
            </Text>,
          );
        }
        images.forEach((im, j) => {
          nodes.push(
            <ViewableImageCard
              key={`img-${i}-${j}`}
              alt={im.alt}
              src={im.src}
              sourceHref={im.sourceHref}
              onOpenUrlInBrowser={onOpenUrlInBrowser}
              onInsertImageToPage={onInsertImageToPage}
              onCropImage={onCropImage}
            />,
          );
        });
        continue;
      }
    }

    // Standalone bare image URL (e.g. https://upload.wikimedia.org/.../dog.jpg)
    if (
      /^https?:\/\/\S+$/i.test(trimmed) &&
      isSafeRenderUrl(trimmed) &&
      isLikelyImageUrl(trimmed)
    ) {
      nodes.push(
        <ViewableImageCard
          key={`bimg-${i}`}
          alt=""
          src={trimmed}
          onOpenUrlInBrowser={onOpenUrlInBrowser}
          onInsertImageToPage={onInsertImageToPage}
          onCropImage={onCropImage}
        />,
      );
      continue;
    }

    // Standalone direct image/video/audio/pdf link
    const mediaLinkMatch = trimmed.match(/^\[([^\]]+)\]\((.+)\)$/);
    if (mediaLinkMatch && isSafeRenderUrl(mediaLinkMatch[2])) {
      const mUrl = mediaLinkMatch[2];
      const mLabel = mediaLinkMatch[1];
      if (isLikelyImageUrl(mUrl)) {
        nodes.push(
          <ViewableImageCard
            key={`limg-${i}`}
            alt={mLabel}
            src={mUrl}
            onOpenUrlInBrowser={onOpenUrlInBrowser}
            onInsertImageToPage={onInsertImageToPage}
            onCropImage={onCropImage}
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
