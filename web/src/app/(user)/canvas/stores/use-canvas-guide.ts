import { useLayoutEffect, useState } from "react";
import { create } from "zustand";
import { useUserStore } from "@/stores/use-user-store";

import type { CanvasLesson } from "../components/canvas-guide";

export const features = ["camera", "panorama", "director"] as const;
export type Feature = typeof features[number];
type Step = CanvasLesson | "dismissed" | `used:${Feature}`;
const usedSteps: Step[] = features.map((feature) => `used:${feature}` as const);
type Progress = Partial<Record<Step, true>>;
const hintSteps: Step[] = ["link", "dismissed"];
const progressKey = (userId: string, step: Step) => `infinite-canvas:guide:${userId}:${step}`;

export const useCanvasGuide = create<{ open: boolean; replay?: CanvasLesson; lesson?: CanvasLesson; progress: Record<string, Progress> }>()(() => ({ open: false, progress: {} }));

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

export function useCanvasPreference<T>(name: string, initial: T, validate: (value: unknown) => value is T) {
    const userId = useUserStore((state) => state.user?.id);
    const key = userId && `infinite-canvas:${userId}:${name}`;
    const [saved, setSaved] = useState<{ key: string; value: T }>();
    useLayoutEffect(() => {
        if (!key) return;
        const read = (event?: StorageEvent) => {
            if (event && event.key !== key) return;
            try {
                const raw = localStorage.getItem(key);
                const value: unknown = raw && JSON.parse(raw);
                setSaved(validate(value) ? { key, value } : undefined);
            } catch (error) {
                console.warn("无法读取画布偏好", error);
            }
        };
        read();
        window.addEventListener("storage", read);
        return () => window.removeEventListener("storage", read);
    }, [key, validate]);
    return [saved && saved.key === key ? saved.value : initial, (value: T) => {
        if (!key) return;
        setSaved({ key, value });
        try { localStorage.setItem(key, JSON.stringify(value)); }
        catch (error) { console.warn("画布偏好仅在当前页面生效", error); }
    }] as const;
}

type Visits = Partial<Record<Feature, { watched: number; closed: number }>>;
function validVisits(value: unknown): value is Visits {
    return !!value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((entry) =>
        Number.isFinite(entry?.watched) && entry.watched > 0 && [0, 5, 10, 20].includes(entry.closed));
}

const reminderDays = [20, 10, 5];

export function useFeatureGuide(hidden: string[]) {
    const used = useGuideProgress(usedSteps);
    const [visits, save] = useCanvasPreference<Visits>("feature-visits", {}, validVisits);
    const [now, setNow] = useState(Date.now);
    let nextDue = Infinity;
    const reminders: Partial<Record<Feature, number>> = {};
    for (const feature of features) {
        const visit = visits[feature];
        if (!visit || hidden.includes(feature) || used?.[`used:${feature}`]) continue;
        for (const day of reminderDays) {
            if (day <= visit.closed) break;
            const due = visit.watched + day * 86400000;
            if (due > now) {
                nextDue = Math.min(nextDue, due);
                continue;
            }
            reminders[feature] = day;
            break;
        }
    }
    useLayoutEffect(() => {
        if (!Number.isFinite(nextDue)) return;
        const refresh = () => setNow(Date.now());
        const timer = window.setTimeout(refresh, Math.min(2147483647, Math.max(0, nextDue - Date.now())));
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [nextDue, now]);
    const unseen = (feature: Feature) => !visits[feature] && !used?.[`used:${feature}`];
    const acknowledge = (feature: Feature) => {
        const visit = visits[feature];
        const day = reminders[feature];
        if (visit && day) save({ ...visits, [feature]: { ...visit, closed: day } });
    };
    const watched = (feature: Feature) => {
        if (!unseen(feature)) return;
        save({ ...visits, [feature]: { watched: Date.now(), closed: 0 } });
        useCanvasGuide.setState({ replay: feature === "director" ? "angle" : feature });
    };
    return { unseen, watched, reminders, acknowledge };
}
