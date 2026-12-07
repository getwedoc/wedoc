import React, { useEffect, useRef, useState } from "react";
import {
  Box,
  Button,
  Group,
  Modal,
  SegmentedControl,
  Slider,
  Stack,
  Text,
  TextInput,
  useComputedColorScheme,
} from "@mantine/core";
import { IconCheck, IconCrop, IconFilePlus } from "@tabler/icons-react";
import {
  cropFitWorkspaceImage,
  insertImageToWedocPage,
} from "@/features/wedoc/wedoc-api";

export interface CropTargetImage {
  src: string;
  alt: string;
  sourceHref?: string;
}

interface WedocImageCropModalProps {
  image: CropTargetImage | null;
  activePageSlug?: string;
  onClose: () => void;
  onCroppedForChat?: (res: { viewUrl: string; alt: string; width?: number; height?: number }) => void;
  onInsertedToPage?: (res: { navigateTo?: string; pageTitle?: string; viewUrl?: string }) => void;
}

const ASPECT_PRESETS = [
  { label: "Free", value: "free", ratio: null as number | null },
  { label: "16:9 Banner", value: "16:9", ratio: 16 / 9 },
  { label: "4:3 Figure", value: "4:3", ratio: 4 / 3 },
  { label: "3:2 Photo", value: "3:2", ratio: 3 / 2 },
  { label: "1:1 Square", value: "1:1", ratio: 1 },
  { label: "2:1 Wide", value: "2:1", ratio: 2 },
];

export function WedocImageCropModal({
  image,
  activePageSlug,
  onClose,
  onCroppedForChat,
  onInsertedToPage,
}: WedocImageCropModalProps) {
  const colorScheme = useComputedColorScheme("light");
  const isDark = colorScheme === "dark";

  const [aspect, setAspect] = useState<string>("16:9");
  const [fitWidth, setFitWidth] = useState<"full" | "medium" | "compact">("medium");
  const [align, setAlign] = useState<"left" | "center" | "right">("center");
  const [caption, setCaption] = useState("");
  const [cropX, setCropX] = useState(0);
  const [cropY, setCropY] = useState(0);
  const [cropW, setCropW] = useState(100);
  const [cropH, setCropH] = useState(100);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [doneMsg, setDoneMsg] = useState("");

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    if (!image) return;
    setCaption(image.alt || "");
    setAspect("free");
    setFitWidth("medium");
    setAlign("center");
    setCropX(0);
    setCropY(0);
    setCropW(100);
    setCropH(100);
    setError("");
    setDoneMsg("");
  }, [image]);

  // Adjust crop rectangle automatically when user selects an aspect ratio preset
  const applyAspectPreset = (nextAspect: string, nat = naturalSize) => {
    setAspect(nextAspect);
    const preset = ASPECT_PRESETS.find((p) => p.value === nextAspect);
    if (!preset || !preset.ratio || !nat || nat.w <= 0 || nat.h <= 0) {
      setCropX(0);
      setCropY(0);
      setCropW(100);
      setCropH(100);
      return;
    }
    const imgRatio = nat.w / nat.h;
    const target = preset.ratio;
    let wPct = 100;
    let hPct = 100;
    if (imgRatio > target) {
      wPct = Math.max(15, Math.min(100, Math.round((target / imgRatio) * 100)));
    } else if (imgRatio < target) {
      hPct = Math.max(15, Math.min(100, Math.round((imgRatio / target) * 100)));
    }
    setCropW(wPct);
    setCropH(hPct);
    setCropX(Math.round((100 - wPct) / 2));
    setCropY(Math.round((100 - hPct) / 2));
  };

  const previewSrc = image
    ? /^https?:\/\//i.test(image.src)
      ? `/api/wedoc/image-proxy?url=${encodeURIComponent(image.src)}`
      : image.src
    : "";

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: cropX,
      origY: cropY,
    };
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dxPct = ((e.clientX - dragRef.current.startX) / rect.width) * 100;
    const dyPct = ((e.clientY - dragRef.current.startY) / rect.height) * 100;
    setCropX(Math.max(0, Math.min(100 - cropW, Math.round(dragRef.current.origX + dxPct))));
    setCropY(Math.max(0, Math.min(100 - cropH, Math.round(dragRef.current.origY + dyPct))));
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
  };

  const runCropAndSave = async (insertIntoPage: boolean) => {
    if (!image || busy) return;
    setBusy(true);
    setError("");
    setDoneMsg("");
    try {
      const cropped = await cropFitWorkspaceImage({
        src: image.src,
        aspectRatio: aspect !== "free" ? aspect : undefined,
        crop: {
          xPct: cropX,
          yPct: cropY,
          widthPct: cropW,
          heightPct: cropH,
        },
        fitWidth,
        caption: caption.trim() || image.alt || "cropped-image",
      });

      if (!cropped.ok || !cropped.viewUrl) {
        setError(cropped.error || "Could not crop image.");
        return;
      }

      if (insertIntoPage) {
        const pxWidth = fitWidth === "full" ? 1040 : fitWidth === "compact" ? 480 : 720;
        const ins = await insertImageToWedocPage({
          pageSlugOrId: activePageSlug,
          imageUrl: cropped.viewUrl,
          alt: caption.trim() || image.alt || "Figure",
          width: pxWidth,
          align,
          caption: caption.trim() || undefined,
        });
        if (!ins.ok) {
          setError(ins.error || "Saved cropped image, but could not insert into page.");
          return;
        }
        setDoneMsg(`Inserted into "${ins.page?.title || "page"}"!`);
        onInsertedToPage?.({
          navigateTo: ins.page?.navigateTo,
          pageTitle: ins.page?.title,
          viewUrl: cropped.viewUrl,
        });
        setTimeout(() => onClose(), 550);
      } else {
        onCroppedForChat?.({
          viewUrl: cropped.viewUrl,
          alt: caption.trim() || image.alt || "Cropped Image",
          width: cropped.width,
          height: cropped.height,
        });
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || "Failed to process image.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      opened={Boolean(image)}
      onClose={onClose}
      title={
        <Group gap={6}>
          <IconCrop size={16} />
          <Text size="sm" fw={700}>
            Crop & Fit Image to Page
          </Text>
        </Group>
      }
      size="lg"
      centered
    >
      {image && (
        <Stack gap="sm">
          {/* Interactive Visual Preview with Draggable Crop Frame */}
          <Box
            style={{
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              background: isDark ? "#0a0a0e" : "#f3f4f6",
              borderRadius: 12,
              padding: 10,
              overflow: "hidden",
            }}
          >
            <div
              ref={containerRef}
              style={{
                position: "relative",
                display: "inline-block",
                maxWidth: "100%",
                maxHeight: 330,
                userSelect: "none",
              }}
            >
              <img
                src={previewSrc}
                alt={image.alt || "Preview"}
                onLoad={(e) => {
                  const im = e.currentTarget;
                  if (im.naturalWidth > 0 && im.naturalHeight > 0) {
                    setNaturalSize({ w: im.naturalWidth, h: im.naturalHeight });
                  }
                }}
                style={{
                  display: "block",
                  maxWidth: "100%",
                  maxHeight: 330,
                  borderRadius: 8,
                  opacity: 0.45,
                }}
              />

              {/* Highlighted Active Crop Box */}
              <div
                onPointerDown={handleDragStart}
                onPointerMove={handleDragMove}
                onPointerUp={handleDragEnd}
                onPointerCancel={handleDragEnd}
                title="Drag to move crop frame"
                style={{
                  position: "absolute",
                  left: `${cropX}%`,
                  top: `${cropY}%`,
                  width: `${cropW}%`,
                  height: `${cropH}%`,
                  border: "2px solid #ffffff",
                  boxShadow: "0 0 0 1px rgba(0,0,0,0.6), 0 4px 16px rgba(0,0,0,0.35)",
                  borderRadius: 6,
                  cursor: "move",
                  overflow: "hidden",
                  touchAction: "none",
                }}
              >
                <img
                  src={previewSrc}
                  alt=""
                  style={{
                    position: "absolute",
                    left: `${(-cropX / Math.max(1, cropW)) * 100}%`,
                    top: `${(-cropY / Math.max(1, cropH)) * 100}%`,
                    width: `${(100 / Math.max(1, cropW)) * 100}%`,
                    height: `${(100 / Math.max(1, cropH)) * 100}%`,
                    maxWidth: "none",
                    pointerEvents: "none",
                  }}
                />
              </div>
            </div>
          </Box>

          {/* Aspect Ratio Presets */}
          <Group gap={6} wrap="wrap">
            {ASPECT_PRESETS.map((p) => (
              <Button
                key={p.value}
                size="compact-xs"
                radius="xl"
                variant={aspect === p.value ? "filled" : "default"}
                onClick={() => applyAspectPreset(p.value)}
              >
                {p.label}
              </Button>
            ))}
          </Group>

          {/* Fine Crop Sliders */}
          <Group grow gap="md">
            <Box>
              <Text size="xs" c="dimmed" mb={2}>
                Width ({cropW}%)
              </Text>
              <Slider
                size="xs"
                min={15}
                max={100}
                value={cropW}
                onChange={(val) => {
                  setAspect("free");
                  setCropW(val);
                  if (cropX + val > 100) setCropX(Math.max(0, 100 - val));
                }}
              />
            </Box>
            <Box>
              <Text size="xs" c="dimmed" mb={2}>
                Height ({cropH}%)
              </Text>
              <Slider
                size="xs"
                min={15}
                max={100}
                value={cropH}
                onChange={(val) => {
                  setAspect("free");
                  setCropH(val);
                  if (cropY + val > 100) setCropY(Math.max(0, 100 - val));
                }}
              />
            </Box>
          </Group>

          {/* Page Fit Width & Alignment */}
          <Group grow align="flex-end" gap="sm">
            <Box>
              <Text size="xs" fw={600} mb={4}>
                Page Fit Width
              </Text>
              <SegmentedControl
                size="xs"
                fullWidth
                value={fitWidth}
                onChange={(v) => setFitWidth(v as any)}
                data={[
                  { label: "Full", value: "full" },
                  { label: "Article (720px)", value: "medium" },
                  { label: "Compact (480px)", value: "compact" },
                ]}
              />
            </Box>
            <Box>
              <Text size="xs" fw={600} mb={4}>
                Alignment
              </Text>
              <SegmentedControl
                size="xs"
                fullWidth
                value={align}
                onChange={(v) => setAlign(v as any)}
                data={[
                  { label: "Left", value: "left" },
                  { label: "Center", value: "center" },
                  { label: "Right", value: "right" },
                ]}
              />
            </Box>
          </Group>

          <TextInput
            size="xs"
            label="Caption / Alt Label"
            placeholder="Describe this figure..."
            value={caption}
            onChange={(e) => setCaption(e.currentTarget.value)}
          />

          {error && (
            <Text size="xs" c="red">
              {error}
            </Text>
          )}
          {doneMsg && (
            <Text size="xs" c="teal" fw={600}>
              {doneMsg}
            </Text>
          )}

          <Group justify="flex-end" gap="xs" mt={4}>
            <Button size="xs" radius="xl" variant="subtle" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button
              size="xs"
              radius="xl"
              variant="default"
              leftSection={<IconCrop size={13} />}
              loading={busy}
              onClick={() => runCropAndSave(false)}
            >
              Save Cropped to Chat
            </Button>
            <Button
              size="xs"
              radius="xl"
              variant="filled"
              leftSection={doneMsg ? <IconCheck size={13} /> : <IconFilePlus size={13} />}
              loading={busy}
              onClick={() => runCropAndSave(true)}
            >
              {activePageSlug ? "Crop & Insert into Page" : "Crop & Create Page"}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
