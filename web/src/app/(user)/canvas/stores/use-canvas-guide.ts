import { useLayoutEffect } from "react";
import { create } from "zustand";
import { useUserStore } from "@/stores/use-user-store";

import type { CanvasLesson } from "../components/canvas-guide";

type Step = CanvasLesson | "dismissed";
type Progress = Partial<Record<Step, true>>;
const hintSteps: Step[] = ["link", "dismissed"];
const progressKey = (userId: string, step: Step) => `infinite-canvas:guide:${userId}:${step}`;

export const useCanvasGuide = create<{ open: boolean; progress: Record<string, Progress> }>()(() => ({ open: false, progress: {} }));

function remember(userId: string, steps: Step[]) {
    const { progress } = useCanvasGuide.getState();
    if (steps.every((step) => progress[userId]?.[step])) return;
    const updated = { ...progress[userId] };
    for (const step of steps) updated[step] = true;
    useCanvasGuide.setState({ progress: { ...progress, [userId]: updated } });
}

export function useGuideProgress(steps: Step[] = hintSteps) {
    const userId = useUserStore((state) => state.user?.id);
    useLayoutEffect(() => {
        if (!userId) return;
        const sync = (event: StorageEvent) => {
            const step = steps.find((item) => progressKey(userId, item) === event.key);
            if (step && event.newValue === "1") remember(userId, [step]);
        };
        window.addEventListener("storage", sync);
        try {
            remember(userId, steps.filter((step) => localStorage.getItem(progressKey(userId, step)) === "1"));
        } catch (error) {
            console.warn("无法读取画布引导进度", error);
        }
        return () => window.removeEventListener("storage", sync);
    }, [userId, steps]);
    return useCanvasGuide((state) => userId ? state.progress[userId] : undefined);
}

export function markGuideStep(step: Step) {
    const userId = useUserStore.getState().user?.id;
    if (!userId || useCanvasGuide.getState().progress[userId]?.[step]) return;
    remember(userId, [step]);
    try {
        localStorage.setItem(progressKey(userId, step), "1");
    } catch (error) {
        console.warn("画布引导进度仅在当前页面生效", error);
    }
}
