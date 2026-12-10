import { applyLiquidAccent, isLiquidAccent, type LiquidAccent } from "@agentdesk/ui";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type Theme = "dark" | "light" | "system";
export type { LiquidAccent };

interface UiState {
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  /** 其他页面跳到对话页时预填的问题，例如“让 Bot 讲解这个项目” */
  chatPrefill: { message: string; agent?: string } | null;
  setChatPrefill: (prefill: UiState["chatPrefill"]) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  accent: LiquidAccent;
  setAccent: (accent: LiquidAccent) => void;
  glassBlur: number;
  setGlassBlur: (blur: number) => void;
  /** @deprecated 已并入全局 theme；保留字段仅用于本地存储迁移 */
  chatLight?: boolean;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  /** 内嵌浏览器实况面板 */
  browserPanelOpen: boolean;
  activeBrowserSessionId: string | null;
  openBrowserPanel: (sessionId: string) => void;
  closeBrowserPanel: () => void;
  setBrowserPanelOpen: (open: boolean) => void;
  /** 低空间弹窗点「帮我看看」后，磁盘页接着开始扫描 */
  pendingDiskScan: boolean;
  setPendingDiskScan: (pending: boolean) => void;
  diskVolume: string | null;
  setDiskVolume: (volumePath: string) => void;
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      paletteOpen: false,
      setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
      chatPrefill: null,
      setChatPrefill: (chatPrefill) => set({ chatPrefill }),
      theme: "dark",
      setTheme: (theme) => set({ theme }),
      accent: "blue",
      setAccent: (accent) => set({ accent }),
      glassBlur: 28,
      setGlassBlur: (glassBlur) => set({ glassBlur }),
      sidebarCollapsed: false,
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      browserPanelOpen: false,
      activeBrowserSessionId: null,
      openBrowserPanel: (sessionId) =>
        set({ browserPanelOpen: true, activeBrowserSessionId: sessionId }),
      closeBrowserPanel: () => set({ browserPanelOpen: false }),
      setBrowserPanelOpen: (browserPanelOpen) => set({ browserPanelOpen }),
      pendingDiskScan: false,
      setPendingDiskScan: (pendingDiskScan) => set({ pendingDiskScan }),
      diskVolume: null,
      setDiskVolume: (diskVolume) => set({ diskVolume }),
    }),
    {
      name: "agentdesk-ui",
      partialize: (s) => ({
        theme: s.theme,
        accent: s.accent,
        glassBlur: s.glassBlur,
        sidebarCollapsed: s.sidebarCollapsed,
      }),
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<UiState> & { chatLight?: boolean };
        // Migrate legacy chatLight preference into global light theme to avoid split state.
        let theme = stored.theme ?? current.theme;
        if (stored.chatLight === true && (theme === "dark" || theme === "system")) {
          theme = "light";
        }
        const accent = isLiquidAccent(stored.accent) ? stored.accent : current.accent;
        return {
          ...current,
          ...stored,
          theme,
          accent,
          chatLight: undefined,
        };
      },
    },
  ),
);

export function isDarkTheme(theme: Theme): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", isDarkTheme(theme));
}

export function applyAccent(accent: LiquidAccent): void {
  applyLiquidAccent(accent);
}

export function applyGlassBlur(blur: number): void {
  const clamped = Math.min(48, Math.max(10, Math.round(blur)));
  document.documentElement.style.setProperty("--ad-glass-blur", `${clamped}px`);
}
