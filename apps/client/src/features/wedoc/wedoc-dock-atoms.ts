import { atom } from "jotai";
import { atomWithWebStorage } from "@/lib/jotai-helper.ts";

export const WEDOC_AI_MIN_WIDTH = 340;
export const WEDOC_AI_DEFAULT_WIDTH = 420;
export const WEDOC_AI_MAX_WIDTH = 720;

export const WEDOC_BROWSER_MIN_WIDTH = 380;
export const WEDOC_BROWSER_DEFAULT_WIDTH = 520;
export const WEDOC_BROWSER_MAX_WIDTH = 960;

export const wedocAiOpenAtom = atom<boolean>(false);
export const wedocAiWidthAtom = atomWithWebStorage<number>(
  "wedoc_ai_dock_width_v1",
  WEDOC_AI_DEFAULT_WIDTH,
);

// Browser panel is strictly optional — closed by default until user opens it
export const wedocBrowserOpenAtom = atom<boolean>(false);
export const wedocBrowserWidthAtom = atomWithWebStorage<number>(
  "wedoc_browser_dock_width_v1",
  WEDOC_BROWSER_DEFAULT_WIDTH,
);

// Opt-in setting: whether background AI research auto-opens the browser dock
export const wedocBrowserAutoOpenAtom = atomWithWebStorage<boolean>(
  "wedoc_browser_auto_open_v1",
  false,
);

// True while user is dragging any dock resize handle (disables transition lag)
export const wedocDockResizingAtom = atom<boolean>(false);

// Active viewport width tracked once for responsive dock calculations
export const wedocViewportWidthAtom = atom<number>(
  typeof window !== "undefined" ? window.innerWidth : 1360,
);

export function computeDockedLayout(params: {
  viewportWidth: number;
  aiOpen: boolean;
  aiWidth: number;
  browserOpen: boolean;
  browserWidth: number;
}) {
  const vw = Math.max(320, params.viewportWidth || 1360);
  const anyOpen = params.aiOpen || params.browserOpen;
  const bothOpen = params.aiOpen && params.browserOpen;

  // On narrow viewports (< 900px), dock overlays cleanly as a full-width sheet with pane switcher
  if (vw < 900) {
    return {
      isOverlayMode: true,
      canShowBothSideBySide: false,
      aiPx: Math.min(vw, Math.max(320, params.aiWidth)),
      browserPx: Math.min(vw, Math.max(320, params.browserWidth)),
      dockRightOffset: 0,
      remainingAppWidth: vw,
      isHeaderCompact: vw < 768,
    };
  }

  // Reserve a guaranteed responsive minimum width for the main WeDoc app (sidebar/editor)
  const minAppWidth = bothOpen ? 360 : 420;
  const maxTotalDock = Math.max(340, vw - minAppWidth);

  let aiPx = params.aiOpen
    ? Math.max(WEDOC_AI_MIN_WIDTH, Math.min(WEDOC_AI_MAX_WIDTH, Math.round(params.aiWidth)))
    : 0;
  let browserPx = params.browserOpen
    ? Math.max(
        WEDOC_BROWSER_MIN_WIDTH,
        Math.min(WEDOC_BROWSER_MAX_WIDTH, Math.round(params.browserWidth)),
      )
    : 0;

  const canShowBothSideBySide = bothOpen && maxTotalDock >= WEDOC_AI_MIN_WIDTH + WEDOC_BROWSER_MIN_WIDTH - 40;

  if (bothOpen && canShowBothSideBySide) {
    const sum = aiPx + browserPx;
    if (sum > maxTotalDock) {
      const ratio = maxTotalDock / sum;
      aiPx = Math.max(320, Math.floor(aiPx * ratio));
      browserPx = Math.max(360, maxTotalDock - aiPx);
    }
  } else if (bothOpen && !canShowBothSideBySide) {
    // Medium screens (900px..1080px): keep docked responsiveness using a single active right pane
    const singleMax = Math.min(Math.max(400, maxTotalDock), 560);
    aiPx = singleMax;
    browserPx = singleMax;
  } else if (params.aiOpen) {
    aiPx = Math.min(aiPx, maxTotalDock);
  } else if (params.browserOpen) {
    browserPx = Math.min(browserPx, maxTotalDock);
  }

  const dockRightOffset = !anyOpen
    ? 0
    : bothOpen && canShowBothSideBySide
      ? aiPx + browserPx
      : params.browserOpen
        ? browserPx
        : aiPx;

  const remainingAppWidth = Math.max(320, vw - dockRightOffset);

  return {
    isOverlayMode: false,
    canShowBothSideBySide,
    aiPx,
    browserPx,
    dockRightOffset,
    remainingAppWidth,
    isHeaderCompact: remainingAppWidth < 860,
  };
}
