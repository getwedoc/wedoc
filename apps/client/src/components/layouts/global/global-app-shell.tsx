import { AppShell, Box, Container, rem } from "@mantine/core";
import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import SettingsSidebar from "@/components/settings/settings-sidebar.tsx";
import { useAtom } from "jotai";
import {
  asideStateAtom,
  desktopSidebarAtom,
  mobileSidebarAtom,
  sidebarWidthAtom,
} from "@/components/layouts/global/hooks/atoms/sidebar-atom.ts";
import {
  computeDockedLayout,
  wedocAiOpenAtom,
  wedocAiWidthAtom,
  wedocBrowserOpenAtom,
  wedocBrowserWidthAtom,
  wedocDockResizingAtom,
  wedocViewportWidthAtom,
} from "@/features/wedoc/wedoc-dock-atoms.ts";
import { WedocAiDrawer } from "@/features/wedoc/wedoc-ai-drawer.tsx";
import { SpaceSidebar } from "@/features/space/components/sidebar/space-sidebar.tsx";
import { lazyWithPrefetch } from "@/lib/lazy-prefetch.ts";

const AiChatSidebar = lazyWithPrefetch(
  () => import("@/ee/ai-chat/components/ai-chat-sidebar.tsx"),
);
import { AppHeader } from "@/components/layouts/global/app-header.tsx";
import Aside from "@/components/layouts/global/aside.tsx";
import classes from "./app-shell.module.css";
import { useTrialEndAction } from "@/ee/hooks/use-trial-end-action.tsx";
import AnnouncementBanners from "@/ee/announcement/components/announcement-banners.tsx";
import GlobalSidebar from "@/components/layouts/global/global-sidebar.tsx";
import { ASIDE_PANEL_ID } from "@/hooks/use-toggle-aside.tsx";
import { LicenseBar } from "@/ee/licence/components/license-bar.tsx";
import { useLicenseReminder } from "@/ee/licence/hooks/use-license-reminder.ts";
import { MAIN_CONTENT_ID, SkipToMain } from "@/components/ui/skip-to-main.tsx";

export default function GlobalAppShell({
  children,
  sessionPending = false,
}: {
  children: React.ReactNode;
  sessionPending?: boolean;
}) {
  const { t } = useTranslation();
  useTrialEndAction(!sessionPending);
  const [mobileOpened, setMobileOpened] = useAtom(mobileSidebarAtom);
  const [desktopOpened, setDesktopOpened] = useAtom(desktopSidebarAtom);
  const [{ isAsideOpen, tab: asideTab }, setAsideState] =
    useAtom(asideStateAtom);
  const [sidebarWidth, setSidebarWidth] = useAtom(sidebarWidthAtom);
  const [aiOpen] = useAtom(wedocAiOpenAtom);
  const [aiWidth] = useAtom(wedocAiWidthAtom);
  const [browserOpen] = useAtom(wedocBrowserOpenAtom);
  const [browserWidth] = useAtom(wedocBrowserWidthAtom);
  const [dockResizing] = useAtom(wedocDockResizingAtom);
  const [viewportWidth, setViewportWidth] = useAtom(wedocViewportWidthAtom);
  const [isResizing, setIsResizing] = useState(false);
  const [announcementsHeight, setAnnouncementsHeight] = useState(0);
  const licenseReminder = useLicenseReminder();
  const sidebarRef = useRef(null);
  const autoCollapsedSidebarRef = useRef(false);

  // Track window width for responsive app + right-edge dock layout
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [setViewportWidth]);

  const dockLayout = computeDockedLayout({
    viewportWidth,
    aiOpen,
    aiWidth,
    browserOpen,
    browserWidth,
  });

  // Push & resize the entire AppShell responsively whenever AI and/or Browser dock is opened
  useEffect(() => {
    const root = document.documentElement;
    const offset = dockLayout.dockRightOffset;
    root.style.setProperty("--wedoc-dock-right", `${offset}px`);
    root.dataset.wedocDockOpen = offset > 0 ? "true" : "false";
    root.dataset.wedocDockResizing = dockResizing ? "true" : "false";
    root.dataset.wedocDockCompact = dockLayout.isHeaderCompact ? "true" : "false";
    return () => {
      root.style.setProperty("--wedoc-dock-right", "0px");
      root.dataset.wedocDockOpen = "false";
      root.dataset.wedocDockResizing = "false";
      root.dataset.wedocDockCompact = "false";
    };
  }, [dockLayout.dockRightOffset, dockLayout.isHeaderCompact, dockResizing]);

  // Auto-collapse left sidebar when docked panels leave tight room for the document editor
  useEffect(() => {
    const anyDockOpen = (aiOpen || browserOpen) && !dockLayout.isOverlayMode;
    if (anyDockOpen && dockLayout.remainingAppWidth < 740 && desktopOpened) {
      autoCollapsedSidebarRef.current = true;
      setDesktopOpened(false);
    } else if (!anyDockOpen && autoCollapsedSidebarRef.current) {
      autoCollapsedSidebarRef.current = false;
      setDesktopOpened(true);
    }
  }, [aiOpen, browserOpen, dockLayout.isOverlayMode, dockLayout.remainingAppWidth, desktopOpened, setDesktopOpened]);

  const startResizing = React.useCallback((mouseDownEvent) => {
    mouseDownEvent.preventDefault();
    setIsResizing(true);
  }, []);

  const stopResizing = React.useCallback(() => {
    setIsResizing(false);
  }, []);

  const resize = React.useCallback(
    (mouseMoveEvent) => {
      if (isResizing) {
        const newWidth =
          mouseMoveEvent.clientX -
          sidebarRef.current.getBoundingClientRect().left;
        if (newWidth < 220) {
          setSidebarWidth(220);
          return;
        }
        if (newWidth > 600) {
          setSidebarWidth(600);
          return;
        }
        setSidebarWidth(newWidth);
      }
    },
    [isResizing],
  );

  useEffect(() => {
    //https://codesandbox.io/p/sandbox/kz9de
    window.addEventListener("mousemove", resize);
    window.addEventListener("mouseup", stopResizing);
    return () => {
      window.removeEventListener("mousemove", resize);
      window.removeEventListener("mouseup", stopResizing);
    };
  }, [resize, stopResizing]);

  const location = useLocation();
  const isSettingsRoute = location.pathname.startsWith("/settings");
  const isSpaceRoute = location.pathname.startsWith("/s/");
  const isAiRoute = location.pathname.startsWith("/ai");
  const isPageRoute = location.pathname.includes("/p/");
  const showGlobalSidebar = !isSpaceRoute && !isSettingsRoute && !isAiRoute;
  const isMobileOverlayOpened = mobileOpened || (isPageRoute && isAsideOpen);

  const closeMobilePanels = () => {
    setMobileOpened(false);
    setAsideState((s) => ({ ...s, isAsideOpen: false }));
  };

  // On mobile only one panel fits; whichever opened last wins
  useEffect(() => {
    if (isAsideOpen) setMobileOpened(false);
  }, [isAsideOpen]);

  useEffect(() => {
    if (mobileOpened) setAsideState((s) => ({ ...s, isAsideOpen: false }));
  }, [mobileOpened]);

  return (
    <>
      <SkipToMain />
      <AppShell
      // Mantine reads numeric sizes as rem; the measured banner height is in px
      header={{ height: `calc(${rem(45)} + ${announcementsHeight}px)` }}
      navbar={{
        width: isSpaceRoute ? sidebarWidth : 300,
        breakpoint: "sm",
        collapsed: {
          mobile: !mobileOpened,
          desktop: !desktopOpened,
        },
      }}
      aside={
        isPageRoute && {
          width: 350,
          breakpoint: "sm",
          collapsed: { mobile: !isAsideOpen, desktop: !isAsideOpen },
        }
      }
      padding="md"
    >
      <AppShell.Header className={classes.header}>
        {!sessionPending && (
          <>
            <AnnouncementBanners
              surface="app"
              onHeightChange={setAnnouncementsHeight}
              leading={
                licenseReminder && (
                  <LicenseBar
                    license={licenseReminder.license}
                    reminder={licenseReminder.reminder}
                    onDismiss={licenseReminder.dismiss}
                  />
                )
              }
              leadingKey={
                licenseReminder
                  ? `${licenseReminder.reminder.state}:${licenseReminder.reminder.step ?? ""}`
                  : undefined
              }
            />
            <Box px="md" h={45}>
              <AppHeader />
            </Box>
          </>
        )}
      </AppShell.Header>
      <AppShell.Navbar
        className={classes.navbar}
        withBorder={false}
        ref={sidebarRef}
        aria-label={
          isSpaceRoute
            ? t("Space navigation")
            : isSettingsRoute
              ? t("Settings navigation")
              : isAiRoute
                ? t("AI navigation")
                : t("Main navigation")
        }
      >
        {!sessionPending && (
          <>
            {isSpaceRoute && (
              <>
                <div className={classes.resizeHandle} onMouseDown={startResizing} />
                <SpaceSidebar />
              </>
            )}
            {isSettingsRoute && <SettingsSidebar />}
            {isAiRoute && (
              <React.Suspense fallback={null}>
                <AiChatSidebar />
              </React.Suspense>
            )}
            {showGlobalSidebar && <GlobalSidebar />}
          </>
        )}
      </AppShell.Navbar>
      <Box
        hiddenFrom="sm"
        className={classes.mobileOverlay}
        mod={{ opened: isMobileOverlayOpened }}
        onClick={closeMobilePanels}
      />
      <AppShell.Main
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        className={classes.main}
      >
        {isSettingsRoute ? (
          <Container size={900} pb={80}>
            {children}
          </Container>
        ) : (
          children
        )}
      </AppShell.Main>

      {isPageRoute && (
        <AppShell.Aside
          id={ASIDE_PANEL_ID}
          tabIndex={-1}
          className={classes.aside}
          p="md"
          withBorder={false}
          aria-label={
            asideTab === "comments"
              ? t("Comments")
              : asideTab === "toc"
                ? t("Table of contents")
                : asideTab === "chat"
                  ? t("AI Chat")
                  : asideTab === "details"
                    ? t("Details")
                    : undefined
          }
        >
          {!sessionPending && <Aside />}
        </AppShell.Aside>
      )}
    </AppShell>
    {!sessionPending && <WedocAiDrawer />}
    </>
  );
}
