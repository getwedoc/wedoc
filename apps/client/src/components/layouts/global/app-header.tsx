import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Tooltip,
  UnstyledButton,
  useComputedColorScheme,
} from "@mantine/core";
import classes from "./app-header.module.css";
import React, { useEffect, useState } from "react";
import TopMenu from "@/components/layouts/global/top-menu.tsx";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  IconDownload,
  IconFolders,
  IconGlobe,
  IconSparkles,
} from "@tabler/icons-react";
import {
  computeDockedLayout,
  wedocAiOpenAtom,
  wedocAiWidthAtom,
  wedocBrowserOpenAtom,
  wedocBrowserWidthAtom,
  wedocViewportWidthAtom,
} from "@/features/wedoc/wedoc-dock-atoms.ts";
import { WedocLanModal } from "@/features/wedoc/wedoc-lan-modal.tsx";
import {
  WedocWorkspacesModal,
  WorkspacesModalTab,
} from "@/features/wedoc/wedoc-workspaces-modal.tsx";
import {
  ImportExportTab,
  WedocImportExportModal,
} from "@/features/wedoc/wedoc-import-export-modal.tsx";
import { WedocInlineAiModal } from "@/features/wedoc/wedoc-inline-ai-modal.tsx";
import useToggleAside from "@/hooks/use-toggle-aside.tsx";
import APP_ROUTE from "@/lib/app-route.ts";
import { useAtom } from "jotai";
import {
  desktopSidebarAtom,
  mobileSidebarAtom,
} from "@/components/layouts/global/hooks/atoms/sidebar-atom.ts";
import { useToggleSidebar } from "@/components/layouts/global/hooks/hooks/use-toggle-sidebar.ts";
import SidebarToggle from "@/components/ui/sidebar-toggle-button.tsx";
import { useTranslation } from "react-i18next";
import useTrial from "@/ee/hooks/use-trial.tsx";
import { isCloud } from "@/lib/config.ts";
import {
  SearchControl,
  SearchMobileControl,
} from "@/features/search/components/search-control.tsx";
import {
  searchSpotlight,
  shareSearchSpotlight,
} from "@/features/search/constants.ts";
import { NotificationPopover } from "@/features/notification/components/notification-popover.tsx";
import { workspaceAtom } from "@/features/user/atoms/current-user-atom.ts";

const links = [
  { link: APP_ROUTE.HOME, label: "Home" },
];

export function AppHeader() {
  const { t } = useTranslation();
  const colorScheme = useComputedColorScheme("light");
  const markSrc =
    colorScheme === "dark"
      ? "/icons/wedoc-mark-light.png"
      : "/icons/wedoc-mark-dark.png";
  const lockupSrc =
    colorScheme === "dark"
      ? "/icons/wedoc-lockup-light.png"
      : "/icons/wedoc-lockup-dark.png";
  const [mobileOpened] = useAtom(mobileSidebarAtom);
  const toggleMobile = useToggleSidebar(mobileSidebarAtom);

  const [desktopOpened] = useAtom(desktopSidebarAtom);
  const toggleDesktop = useToggleSidebar(desktopSidebarAtom);
  const { isTrial, trialDaysLeft } = useTrial();
  const location = useLocation();
  const navigate = useNavigate();
  const toggleAside = useToggleAside();
  const [workspace] = useAtom(workspaceAtom);
  const aiChatEnabled = workspace?.settings?.ai?.chat === true;
  const [aiDrawerOpened, setAiDrawerOpened] = useAtom(wedocAiOpenAtom);
  const [aiWidth] = useAtom(wedocAiWidthAtom);
  const [browserOpened, setBrowserOpened] = useAtom(wedocBrowserOpenAtom);
  const [browserWidth] = useAtom(wedocBrowserWidthAtom);
  const [viewportWidth] = useAtom(wedocViewportWidthAtom);
  const dockLayout = computeDockedLayout({
    viewportWidth,
    aiOpen: aiDrawerOpened,
    aiWidth,
    browserOpen: browserOpened,
    browserWidth,
  });
  const isCompactHeader = dockLayout.isHeaderCompact;
  const [lanModalOpened, setLanModalOpened] = useState(false);
  const [workspacesModalOpened, setWorkspacesModalOpened] = useState(false);
  const [workspacesTab, setWorkspacesTab] = useState<WorkspacesModalTab>("local");
  const [importExportOpened, setImportExportOpened] = useState(false);
  const [importExportTab, setImportExportTab] = useState<ImportExportTab>("import");
  const [inlineAiOpened, setInlineAiOpened] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<{
    latestVersion: string;
    downloadUrl: string;
    releaseUrl: string;
  } | null>(null);

  useEffect(() => {
    const desktop = (window as any).wedocDesktop;
    if (!desktop || typeof desktop.checkUpdates !== "function") return;
    let active = true;
    const timer = setTimeout(() => {
      desktop
        .checkUpdates(false)
        .then((res: any) => {
          if (active && res?.ok && res?.updateAvailable && res?.latestVersion) {
            setAvailableUpdate({
              latestVersion: res.latestVersion,
              downloadUrl: res.downloadUrl || res.releaseUrl,
              releaseUrl: res.releaseUrl,
            });
          }
        })
        .catch(() => {});
    }, 4000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const onOpenGraph = () => navigate("/graph");
    const onOpenLan = () => setLanModalOpened(true);
    const onOpenAi = () => setAiDrawerOpened((prev) => !prev);
    const onToggleBrowser = () => setBrowserOpened((prev) => !prev);
    const onOpenBrowser = () => setBrowserOpened(true);
    const onOpenWorkspaces = () => {
      setWorkspacesTab("local");
      setWorkspacesModalOpened(true);
    };
    const onOpenNewWorkspace = () => {
      setWorkspacesTab("create");
      setWorkspacesModalOpened(true);
    };
    const onOpenRemoteServers = () => {
      setWorkspacesTab("remote");
      setWorkspacesModalOpened(true);
    };
    const onOpenImport = () => {
      setImportExportTab("import");
      setImportExportOpened(true);
    };
    const onOpenExport = () => {
      setImportExportTab("export");
      setImportExportOpened(true);
    };
    const onOpenInlineAi = () => setInlineAiOpened(true);
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        onOpenInlineAi();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === "i") {
          e.preventDefault();
          onOpenImport();
        } else if (key === "e") {
          e.preventDefault();
          onOpenExport();
        } else if (key === "b") {
          e.preventDefault();
          onToggleBrowser();
        } else if (key === "a") {
          e.preventDefault();
          onOpenAi();
        }
      }
    };
    window.addEventListener("wedoc:open-graph", onOpenGraph);
    window.addEventListener("wedoc:open-lan-share", onOpenLan);
    window.addEventListener("wedoc:open-ai-drawer", onOpenAi);
    window.addEventListener("wedoc:toggle-browser", onToggleBrowser);
    window.addEventListener("wedoc:open-browser", onOpenBrowser);
    window.addEventListener("wedoc:open-workspaces", onOpenWorkspaces);
    window.addEventListener("wedoc:open-new-workspace", onOpenNewWorkspace);
    window.addEventListener("wedoc:open-remote-servers", onOpenRemoteServers);
    window.addEventListener("wedoc:open-import", onOpenImport);
    window.addEventListener("wedoc:open-export", onOpenExport);
    window.addEventListener("wedoc:open-inline-ai", onOpenInlineAi);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("wedoc:open-inline-ai", onOpenInlineAi);
      window.removeEventListener("wedoc:open-graph", onOpenGraph);
      window.removeEventListener("wedoc:open-lan-share", onOpenLan);
      window.removeEventListener("wedoc:open-ai-drawer", onOpenAi);
      window.removeEventListener("wedoc:toggle-browser", onToggleBrowser);
      window.removeEventListener("wedoc:open-browser", onOpenBrowser);
      window.removeEventListener("wedoc:open-workspaces", onOpenWorkspaces);
      window.removeEventListener("wedoc:open-new-workspace", onOpenNewWorkspace);
      window.removeEventListener("wedoc:open-remote-servers", onOpenRemoteServers);
      window.removeEventListener("wedoc:open-import", onOpenImport);
      window.removeEventListener("wedoc:open-export", onOpenExport);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [navigate, setAiDrawerOpened, setBrowserOpened]);

  const isPageRoute = location.pathname.includes("/p/");

  const items = links.map((link) => (
    <Link key={link.label} to={link.link} className={classes.link}>
      {t(link.label)}
    </Link>
  ));

  return (
    <>
      <Group h="100%" px="md" justify="space-between" wrap={"nowrap"}>
        <Group wrap="nowrap">
          <Tooltip label={t("Sidebar toggle")}>
            <SidebarToggle
              aria-label={t("Sidebar toggle")}
              opened={mobileOpened}
              onClick={toggleMobile}
              hiddenFrom="sm"
              size="sm"
            />
          </Tooltip>

          <Tooltip label={t("Sidebar toggle")}>
            <SidebarToggle
              aria-label={t("Sidebar toggle")}
              opened={desktopOpened}
              onClick={toggleDesktop}
              visibleFrom="sm"
              size="sm"
            />
          </Tooltip>

          <Link to="/home" className={classes.brand} aria-label="WeDoc">
            <Box hiddenFrom="sm" className={classes.brandIcon}>
              <img
                src={markSrc}
                alt="WeDoc"
                height={24}
                style={{ width: "auto", display: "block" }}
              />
            </Box>
            <Box visibleFrom="sm" className={classes.brandIcon}>
              <img
                src={lockupSrc}
                alt="WeDoc"
                height={24}
                style={{ width: "auto", display: "block", userSelect: "none" }}
              />
            </Box>
          </Link>

          {!isCompactHeader && (
            <Group ml={28} gap={5} className={classes.links} visibleFrom="sm">
              {items}
            </Group>
          )}
        </Group>

        <div style={{ minWidth: 0 }}>
          {!isCompactHeader ? (
            <>
              <Group visibleFrom="sm">
                <SearchControl onClick={searchSpotlight.open} />
              </Group>
              <Group hiddenFrom="sm">
                <SearchMobileControl onSearch={searchSpotlight.open} />
              </Group>
            </>
          ) : (
            <SearchMobileControl onSearch={searchSpotlight.open} />
          )}
        </div>

        <Group px={isCompactHeader ? 4 : "sm"} gap={6} wrap="nowrap">
          <Tooltip label={aiDrawerOpened ? "Hide AI & MCP (Cmd+Shift+A)" : "Open AI & MCP (Cmd+Shift+A)"} withArrow>
            {isCompactHeader ? (
              <ActionIcon
                size="md"
                radius="md"
                variant={aiDrawerOpened ? "filled" : "default"}
                onClick={() => setAiDrawerOpened((prev) => !prev)}
                aria-label="Toggle AI & MCP panel"
              >
                <IconSparkles size={15} stroke={1.9} />
              </ActionIcon>
            ) : (
              <Button
                size="compact-sm"
                variant={aiDrawerOpened ? "filled" : "default"}
                leftSection={<IconSparkles size={15} stroke={1.9} />}
                onClick={() => setAiDrawerOpened((prev) => !prev)}
                visibleFrom="sm"
              >
                AI &amp; MCP
              </Button>
            )}
          </Tooltip>
          <Tooltip
            label={browserOpened ? "Close Edge Browser (Cmd+Shift+B)" : "Open Optional Edge Browser (Cmd+Shift+B)"}
            withArrow
          >
            {isCompactHeader ? (
              <ActionIcon
                size="md"
                radius="md"
                variant={browserOpened ? "filled" : "default"}
                onClick={() => setBrowserOpened((prev) => !prev)}
                aria-label="Toggle Edge Browser panel"
              >
                <IconGlobe size={15} stroke={1.9} />
              </ActionIcon>
            ) : (
              <Button
                size="compact-sm"
                variant={browserOpened ? "filled" : "default"}
                leftSection={<IconGlobe size={15} stroke={1.9} />}
                onClick={() => setBrowserOpened((prev) => !prev)}
                visibleFrom="sm"
              >
                Browser
              </Button>
            )}
          </Tooltip>
          {!isCompactHeader && (
            <Button
              size="compact-sm"
              variant="default"
              leftSection={<IconFolders size={15} stroke={1.9} />}
              onClick={() => {
                setWorkspacesTab("local");
                setWorkspacesModalOpened(true);
              }}
              visibleFrom="sm"
            >
              Workspaces
            </Button>
          )}
          {aiChatEnabled && (
            <>
              <UnstyledButton
                component={Link}
                to="/ai"
                className={classes.link}
                visibleFrom="sm"
                onClick={(e: React.MouseEvent) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) {
                    return;
                  }
                  if (isPageRoute) {
                    e.preventDefault();
                    toggleAside("chat");
                  }
                }}
              >
                {t("AI Chat")}
              </UnstyledButton>
              <Tooltip label={t("AI Chat")} openDelay={250} withArrow>
                <ActionIcon
                  component={Link}
                  to="/ai"
                  variant="subtle"
                  color="dark"
                  size="sm"
                  hiddenFrom="sm"
                  aria-label={t("AI Chat")}
                  onClick={(e: React.MouseEvent) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) {
                      return;
                    }
                    if (isPageRoute) {
                      e.preventDefault();
                      toggleAside("chat");
                    }
                  }}
                >
                  <IconSparkles size={20} stroke={2} />
                </ActionIcon>
              </Tooltip>
            </>
          )}
          {availableUpdate && !isCompactHeader && (
            <Tooltip
              label={`WeDoc v${availableUpdate.latestVersion} is available — click to download`}
              withArrow
            >
              <Button
                size="compact-xs"
                variant="outline"
                leftSection={<IconDownload size={13} stroke={2} />}
                onClick={() => {
                  const desktop = (window as any).wedocDesktop;
                  const target = availableUpdate.downloadUrl || availableUpdate.releaseUrl;
                  if (desktop?.openExternal) {
                    desktop.openExternal(target);
                  } else {
                    window.open(target, "_blank", "noopener");
                  }
                }}
                visibleFrom="md"
              >
                v{availableUpdate.latestVersion}
              </Button>
            </Tooltip>
          )}
          <NotificationPopover />
          {isCloud() && isTrial && trialDaysLeft !== 0 && (
            <Badge
              variant="light"
              style={{ cursor: "pointer" }}
              component={Link}
              to={APP_ROUTE.SETTINGS.WORKSPACE.BILLING}
              visibleFrom="xs"
            >
              {trialDaysLeft === 1
                ? "1 day left"
                : `${trialDaysLeft} days left`}
            </Badge>
          )}
          <TopMenu />
        </Group>
      </Group>
      <WedocLanModal
        opened={lanModalOpened}
        onClose={() => setLanModalOpened(false)}
      />
      <WedocWorkspacesModal
        opened={workspacesModalOpened}
        initialTab={workspacesTab}
        onClose={() => setWorkspacesModalOpened(false)}
      />
      <WedocImportExportModal
        opened={importExportOpened}
        initialTab={importExportTab}
        onClose={() => setImportExportOpened(false)}
      />
      <WedocInlineAiModal
        opened={inlineAiOpened}
        onClose={() => setInlineAiOpened(false)}
      />
    </>
  );
}
