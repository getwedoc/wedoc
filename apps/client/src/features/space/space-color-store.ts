import { useEffect, useState } from "react";

export const FOLDER_COLOR_SWATCHES = [
  "#18181B", // Obsidian
  "#1D4ED8", // Cobalt
  "#0F766E", // Deep Teal
  "#6D28D9", // Royal Violet
  "#B45309", // Burnished Amber
  "#BE123C", // Crimson
  "#15803D", // Forest Green
  "#334155", // Slate
];

const STORAGE_KEY = "wedoc_space_colors_v1";
const EVENT_NAME = "wedoc-space-color-change";

function hashColor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (h * 31 + key.charCodeAt(i)) >>> 0;
  }
  return FOLDER_COLOR_SWATCHES[h % FOLDER_COLOR_SWATCHES.length];
}

export function readSpaceColors(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function getSpaceColor(spaceKey?: string | null): string {
  if (!spaceKey) return FOLDER_COLOR_SWATCHES[0];
  const map = readSpaceColors();
  return map[spaceKey] || hashColor(spaceKey);
}

export function setSpaceColor(spaceKey: string, color: string) {
  if (!spaceKey || !/^#[0-9a-fA-F]{6}$/.test(color)) return;
  const map = readSpaceColors();
  map[spaceKey] = color;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {}
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { spaceKey, color } }));
}

export function getContrastText(hex: string): string {
  const clean = String(hex || "#18181B").replace("#", "");
  if (clean.length !== 6) return "#ffffff";
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? "#0a0a0a" : "#ffffff";
}

export function useSpaceColor(spaceKey?: string | null): [string, (color: string) => void] {
  const [color, setColorState] = useState<string>(() => getSpaceColor(spaceKey));

  useEffect(() => {
    setColorState(getSpaceColor(spaceKey));
    const onChange = () => setColorState(getSpaceColor(spaceKey));
    window.addEventListener(EVENT_NAME, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(EVENT_NAME, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [spaceKey]);

  const update = (next: string) => {
    if (!spaceKey) return;
    setSpaceColor(spaceKey, next);
    setColorState(next);
  };

  return [color, update];
}
