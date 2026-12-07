import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Modal,
  Paper,
  Select,
  Stack,
  Switch,
  Tabs,
  Text,
} from "@mantine/core";
import {
  IconDownload,
  IconFileExport,
  IconFileImport,
  IconFileText,
  IconFileZip,
  IconPrinter,
  IconUpload,
} from "@tabler/icons-react";
import { notifications } from "@mantine/notifications";
import api from "@/lib/api-client";
import { exportPage, importPage, importZip } from "@/features/page/services/page-service";
import { exportSpace } from "@/features/space/services/space-service";
import { ExportFormat } from "@/features/page/types/page.types";
import { queryClient } from "@/main";

export type ImportExportTab = "import" | "export";

interface SpaceOption {
  id: string;
  name: string;
  slug: string;
}

interface WedocImportExportModalProps {
  opened: boolean;
  initialTab?: ImportExportTab;
  onClose: () => void;
}

const DIRECT_IMPORT_EXTS = [
  ".md",
  ".markdown",
  ".html",
  ".htm",
  ".txt",
  ".docx",
  ".pdf",
  ".csv",
  ".json",
  ".xml",
  ".yaml",
  ".yml",
];

export function WedocImportExportModal({
  opened,
  initialTab = "import",
  onClose,
}: WedocImportExportModalProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [spaces, setSpaces] = useState<SpaceOption[]>([]);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>("");
  const [currentPageInfo, setCurrentPageInfo] = useState<{
    id: string;
    title: string;
    slugId: string;
    spaceSlug: string;
  } | null>(null);

  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importLog, setImportLog] = useState<
    Array<{ fileName: string; ok: boolean; message: string; url?: string }>
  >([]);

  const [includeSubpages, setIncludeSubpages] = useState(false);
  const [includeAttachments, setIncludeAttachments] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Extract active spaceSlug / pageSlug from URL (/s/:spaceSlug or /s/:spaceSlug/p/:pageSlug)
  const routeMatch = location.pathname.match(/^\/s\/([^/]+)(?:\/p\/([^/]+))?/);
  const routeSpaceSlug = routeMatch?.[1] || "";
  const routePageSlug = routeMatch?.[2] || "";

  useEffect(() => {
    if (!opened) return;
    setActiveTab(initialTab);
    setImportLog([]);

    api
      .post("/spaces", { limit: 100 })
      .then((res) => {
        const list: SpaceOption[] = (res.data?.items || []).map((s: any) => ({
          id: s.id,
          name: s.name,
          slug: s.slug,
        }));
        setSpaces(list);
        const matched = routeSpaceSlug
          ? list.find((s) => s.slug === routeSpaceSlug)
          : undefined;
        if (matched) {
          setSelectedSpaceId(matched.id);
        } else if (list.length > 0 && !selectedSpaceId) {
          setSelectedSpaceId(list[0].id);
        }
      })
      .catch(() => {});

    if (routePageSlug) {
      const slugId = routePageSlug.split("-").pop() || routePageSlug;
      api
        .post("/pages/info", { pageId: slugId })
        .then((res) => {
          const p = res.data;
          if (p?.id) {
            setCurrentPageInfo({
              id: p.id,
              title: p.title || "Untitled",
              slugId: p.slugId,
              spaceSlug: routeSpaceSlug,
            });
          } else {
            setCurrentPageInfo(null);
          }
        })
        .catch(() => setCurrentPageInfo(null));
    } else {
      setCurrentPageInfo(null);
    }
  }, [opened, initialTab, routeSpaceSlug, routePageSlug]);

  const selectedSpace = spaces.find((s) => s.id === selectedSpaceId) || spaces[0];

  const handleImportFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (!selectedSpace?.id) {
      notifications.show({
        color: "red",
        message: "Select a destination Space folder first.",
      });
      return;
    }

    setImporting(true);
    const results: Array<{ fileName: string; ok: boolean; message: string; url?: string }> = [];
    let lastPageUrl: string | null = null;

    for (const file of files) {
      const lower = file.name.toLowerCase();
      const dotIdx = lower.lastIndexOf(".");
      const ext = dotIdx >= 0 ? lower.slice(dotIdx) : "";
      try {
        if (ext === ".zip") {
          await importZip(file, selectedSpace.id, "generic");
          results.push({
            fileName: file.name,
            ok: true,
            message: "ZIP archive queued for bulk import into " + selectedSpace.name,
          });
        } else if (DIRECT_IMPORT_EXTS.includes(ext)) {
          const page = await importPage(file, selectedSpace.id);
          const url = `/s/${selectedSpace.slug}/p/${page.slugId}`;
          lastPageUrl = url;
          results.push({
            fileName: file.name,
            ok: true,
            message: `Imported as "${page.title || file.name}"`,
            url,
          });
        } else {
          results.push({
            fileName: file.name,
            ok: false,
            message: `Unsupported page format (${ext || "unknown"}). To attach videos/audio/binaries of any size, drag them directly into a page editor.`,
          });
        }
      } catch (err: any) {
        results.push({
          fileName: file.name,
          ok: false,
          message: err?.response?.data?.message || err?.message || "Import failed",
        });
      }
    }

    setImportLog(results);
    setImporting(false);

    await queryClient.invalidateQueries({ queryKey: ["root-sidebar-pages", selectedSpace.id] });
    await queryClient.invalidateQueries({ queryKey: ["recent-changes"] });

    const okCount = results.filter((r) => r.ok).length;
    if (okCount > 0) {
      notifications.show({
        message: `Imported ${okCount} file${okCount === 1 ? "" : "s"} into ${selectedSpace.name}.`,
      });
      if (files.length === 1 && lastPageUrl) {
        onClose();
        navigate(lastPageUrl);
      }
    }
  };

  const handleExportPage = async (format: ExportFormat) => {
    if (!currentPageInfo) return;
    setExporting(true);
    try {
      await exportPage({
        pageId: currentPageInfo.id,
        format,
        includeChildren: includeSubpages,
        includeAttachments,
      });
      notifications.show({ message: `Exported "${currentPageInfo.title}" as ${format.toUpperCase()}.` });
    } catch (err: any) {
      notifications.show({
        color: "red",
        message: err?.response?.data?.message || "Page export failed.",
      });
    } finally {
      setExporting(false);
    }
  };

  const handleExportSpace = async (format: ExportFormat) => {
    if (!selectedSpace) return;
    setExporting(true);
    try {
      await exportSpace({
        spaceId: selectedSpace.id,
        format,
        includeAttachments,
      });
      notifications.show({
        message: `Exported Space "${selectedSpace.name}" as ${format.toUpperCase()} ZIP.`,
      });
    } catch (err: any) {
      notifications.show({
        color: "red",
        message: err?.response?.data?.message || "Space export failed.",
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="Import & Export (Unlimited Local Size)"
      centered
      size="lg"
    >
      <Stack gap="md">
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          <Badge variant="filled" size="sm">
            No File Size Limit
          </Badge>
          <Text size="xs" c="dimmed">
            Shortcuts: Cmd+Shift+I (Import) · Cmd+Shift+E (Export)
          </Text>
        </Group>

        <Tabs value={activeTab} onChange={(v) => setActiveTab(v || "import")}>
          <Tabs.List grow mb="md">
            <Tabs.Tab value="import" leftSection={<IconFileImport size={15} />}>
              Import Files
            </Tabs.Tab>
            <Tabs.Tab value="export" leftSection={<IconFileExport size={15} />}>
              Export Page / Space
            </Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="import">
            <Stack gap="sm">
              <Select
                label="Import Into Folder (Space)"
                value={selectedSpace?.id || ""}
                onChange={(v) => v && setSelectedSpaceId(v)}
                data={spaces.map((s) => ({ value: s.id, label: s.name }))}
              />

              <Paper
                p="xl"
                radius="md"
                withBorder
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  if (e.dataTransfer.files?.length) {
                    handleImportFiles(e.dataTransfer.files);
                  }
                }}
                style={{
                  textAlign: "center",
                  borderStyle: "dashed",
                  borderWidth: 2,
                  opacity: importing ? 0.65 : 1,
                  transform: dragging ? "scale(0.99)" : "scale(1)",
                  transition: "transform 0.16s cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              >
                <Stack align="center" gap="xs">
                  <IconUpload size={26} stroke={1.8} />
                  <Text fw={600} size="sm">
                    Drop files here to import with zero size limit
                  </Text>
                  <Text size="xs" c="dimmed">
                    Supports Markdown (.md), Word (.docx), PDF (.pdf), HTML, Text (.txt), CSV, JSON, YAML, and ZIP archives.
                  </Text>

                  <Group gap="xs" mt="xs" justify="center" wrap="wrap">
                    <Button
                      size="xs"
                      loading={importing}
                      leftSection={<IconFileText size={14} />}
                      onClick={() => docInputRef.current?.click()}
                    >
                      Import Documents (PDF / DOCX / MD / TXT)
                    </Button>
                    <Button
                      size="xs"
                      variant="default"
                      loading={importing}
                      leftSection={<IconFileZip size={14} />}
                      onClick={() => zipInputRef.current?.click()}
                    >
                      Import ZIP / Notion Archive
                    </Button>
                  </Group>
                </Stack>
              </Paper>

              <input
                ref={docInputRef}
                type="file"
                multiple
                accept=".md,.markdown,.html,.htm,.txt,.docx,.pdf,.csv,.json,.xml,.yaml,.yml"
                style={{ display: "none" }}
                onChange={(e) => {
                  if (e.target.files?.length) {
                    handleImportFiles(e.target.files);
                    e.target.value = "";
                  }
                }}
              />
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip"
                style={{ display: "none" }}
                onChange={(e) => {
                  if (e.target.files?.length) {
                    handleImportFiles(e.target.files);
                    e.target.value = "";
                  }
                }}
              />

              {importLog.length > 0 && (
                <Stack gap={6}>
                  {importLog.map((item, idx) => (
                    <Paper key={idx} p="xs" radius="sm" withBorder>
                      <Group justify="space-between" align="center" gap="xs" wrap="nowrap">
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Text size="xs" fw={600} lineClamp={1}>
                            {item.fileName}
                          </Text>
                          <Text size="xs" c={item.ok ? "dimmed" : "red"}>
                            {item.message}
                          </Text>
                        </Box>
                        {item.url && (
                          <Button
                            size="compact-xs"
                            variant="default"
                            onClick={() => {
                              onClose();
                              navigate(item.url!);
                            }}
                          >
                            Open
                          </Button>
                        )}
                      </Group>
                    </Paper>
                  ))}
                </Stack>
              )}
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="export">
            <Stack gap="md">
              <Group gap="lg" wrap="wrap">
                <Switch
                  size="sm"
                  label="Include attachments"
                  checked={includeAttachments}
                  onChange={(e) => setIncludeAttachments(e.currentTarget.checked)}
                />
                {currentPageInfo && (
                  <Switch
                    size="sm"
                    label="Include subpages"
                    checked={includeSubpages}
                    onChange={(e) => setIncludeSubpages(e.currentTarget.checked)}
                  />
                )}
              </Group>

              <Paper p="md" radius="md" withBorder>
                <Stack gap="xs">
                  <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                    Current Page
                  </Text>
                  {currentPageInfo ? (
                    <>
                      <Text size="sm" fw={600}>
                        {currentPageInfo.title}
                      </Text>
                      <Group gap="xs" wrap="wrap" mt={4}>
                        <Button
                          size="xs"
                          loading={exporting}
                          leftSection={<IconDownload size={14} />}
                          onClick={() => handleExportPage(ExportFormat.Markdown)}
                        >
                          Export Markdown (.md)
                        </Button>
                        <Button
                          size="xs"
                          variant="default"
                          loading={exporting}
                          leftSection={<IconDownload size={14} />}
                          onClick={() => handleExportPage(ExportFormat.HTML)}
                        >
                          Export HTML (.html)
                        </Button>
                        <Button
                          size="xs"
                          variant="default"
                          leftSection={<IconPrinter size={14} />}
                          onClick={() => {
                            onClose();
                            setTimeout(() => window.print(), 200);
                          }}
                        >
                          Save / Print PDF
                        </Button>
                      </Group>
                    </>
                  ) : (
                    <Text size="xs" c="dimmed">
                      Open any page to export it individually, or export an entire Space below.
                    </Text>
                  )}
                </Stack>
              </Paper>

              <Divider />

              <Paper p="md" radius="md" withBorder>
                <Stack gap="xs">
                  <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                    Entire Folder (Space)
                  </Text>
                  <Select
                    value={selectedSpace?.id || ""}
                    onChange={(v) => v && setSelectedSpaceId(v)}
                    data={spaces.map((s) => ({ value: s.id, label: s.name }))}
                  />
                  <Group gap="xs" wrap="wrap" mt={4}>
                    <Button
                      size="xs"
                      loading={exporting}
                      leftSection={<IconFileZip size={14} />}
                      onClick={() => handleExportSpace(ExportFormat.Markdown)}
                    >
                      Export Space Markdown ZIP
                    </Button>
                    <Button
                      size="xs"
                      variant="default"
                      loading={exporting}
                      leftSection={<IconFileZip size={14} />}
                      onClick={() => handleExportSpace(ExportFormat.HTML)}
                    >
                      Export Space HTML ZIP
                    </Button>
                  </Group>
                </Stack>
              </Paper>
            </Stack>
          </Tabs.Panel>
        </Tabs>
      </Stack>
    </Modal>
  );
}
