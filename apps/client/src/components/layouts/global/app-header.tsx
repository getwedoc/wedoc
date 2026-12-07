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
  IconArrowsLeftRight,
  IconFolders,
  IconSparkles,
  IconTopologyStar3,
  IconWifi,
} from "@tabler/icons-react";
import { WedocAiDrawer } from "@/features/wedoc/wedoc-ai-drawer.tsx";
import { WedocLanModal } from "@/features/wedoc/wedoc-lan-modal.tsx";
import {
  WedocWorkspacesModal,
  WorkspacesModalTab,
} from "@/features/wedoc/wedoc-workspaces-modal.tsx";
import {
  ImportExportTab,
  WedocImportExportModal,
} from "@/features/wedoc/wedoc-import-export-modal.tsx";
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
  const [aiDrawerOpened, setAiDrawerOpened] = useState(false);
  const [lanModalOpened, setLanModalOpened] = useState(false);
  const [workspacesModalOpened, setWorkspacesModalOpened] = useState(false);
  const [workspacesTab, setWorkspacesTab] = useState<WorkspacesModalTab>("local");
  const [importExportOpened, setImportExportOpened] = useState(false);
  const [importExportTab, setImportExportTab] = useState<ImportExportTab>("import");

  useEffect(() => {
    const onOpenGraph = () => navigate("/graph");
    const onOpenLan = () => setLanModalOpened(true);
    const onOpenAi = () => setAiDrawerOpened(true);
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
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === "i") {
          e.preventDefault();
          onOpenImport();
        } else if (key === "e") {
          e.preventDefault();
          onOpenExport();
        }
      }
    };
    window.addEventListener("wedoc:open-graph", onOpenGraph);
    window.addEventListener("wedoc:open-lan-share", onOpenLan);
    window.addEventListener("wedoc:open-ai-drawer", onOpenAi);
    window.addEventListener("wedoc:open-workspaces", onOpenWorkspaces);
    window.addEventListener("wedoc:open-new-workspace", onOpenNewWorkspace);
    window.addEventListener("wedoc:open-remote-servers", onOpenRemoteServers);
    window.addEventListener("wedoc:open-import", onOpenImport);
    window.addEventListener("wedoc:open-export", onOpenExport);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("wedoc:open-graph", onOpenGraph);
      window.removeEventListener("wedoc:open-lan-share", onOpenLan);
      window.removeEventListener("wedoc:open-ai-drawer", onOpenAi);
      window.removeEventListener("wedoc:open-workspaces", onOpenWorkspaces);
      window.removeEventListener("wedoc:open-new-workspace", onOpenNewWorkspace);
      window.removeEventListener("wedoc:open-remote-servers", onOpenRemoteServers);
      window.removeEventListener("wedoc:open-import", onOpenImport);
      window.removeEventListener("wedoc:open-export", onOpenExport);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [navigate]);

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

          <Group ml={50} gap={5} className={classes.links} visibleFrom="sm">
            {items}
          </Group>
        </Group>

        <div>
          <Group visibleFrom="sm">
            <SearchControl onClick={searchSpotlight.open} />
          </Group>
          <Group hiddenFrom="sm">
            <SearchMobileControl onSearch={searchSpotlight.open} />
          </Group>
        </div>

        <Group px={"sm"} gap="xs" wrap="nowrap">
          <Button
            size="compact-sm"
            variant="default"
            leftSection={<IconArrowsLeftRight size={15} stroke={1.9} />}
            onClick={() => {
              setImportExportTab("import");
              setImportExportOpened(true);
            }}
            visibleFrom="md"
          >
            Import / Export
          </Button>
          <Button
            component={Link}
            to="/graph"
            size="compact-sm"
            variant={location.pathname === "/graph" ? "filled" : "default"}
            leftSection={<IconTopologyStar3 size={15} stroke={1.9} />}
            visibleFrom="md"
          >
            Knowledge Graph
          </Button>
          <Button
            size="compact-sm"
            variant="default"
            leftSection={<IconWifi size={15} stroke={1.9} />}
            onClick={() => setLanModalOpened(true)}
            visibleFrom="md"
          >
            Wi-Fi Share
          </Button>
          <Button
            size="compact-sm"
            variant="default"
            leftSection={<IconSparkles size={15} stroke={1.9} />}
            onClick={() => setAiDrawerOpened(true)}
            visibleFrom="sm"
          >
            AI &amp; MCP
          </Button>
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
      <WedocAiDrawer
        opened={aiDrawerOpened}
        onClose={() => setAiDrawerOpened(false)}
      />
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
    </>
  );
}
