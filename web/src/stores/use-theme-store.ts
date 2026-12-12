import { create } from "zustand";
import { persist } from "zustand/middleware";
import { usePathname } from "next/navigation";
import { canvasThemes, workbenchTheme } from "@/lib/canvas-theme";

export type ThemeName = "light" | "dark";

type ThemeStore = {
    theme: ThemeName;
    setTheme: (theme: ThemeName) => void;
};

export const useThemeStore = create<ThemeStore>()(
    persist(
        (set) => ({
            theme: "dark",
            setTheme: (theme) => set({ theme }),
        }),
        { name: "infinite-canvas:theme_store" },
    ),
);

export function useCreationTheme() {
    const mode = useThemeStore((state) => state.theme);
    return workbenchTheme(usePathname(), mode) ?? canvasThemes[mode];
}
