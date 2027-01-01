"use client";

import { App, Modal } from "antd";
import localforage from "localforage";
import { Maximize2, Minimize2, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { canvasThemes } from "@/lib/canvas-theme";

type PosePayload = { image: string; scene?: Record<string, unknown> | null };
const storageKey = (projectId: string) => `canvas_pose_studio_${projectId}`;

export default function CanvasPoseStudio({ projectId, theme, onClose, onGenerate }: {
    projectId: string;
    theme: "light" | "dark";
    onClose: () => void;
    onGenerate: (payload: { image: string; prompt: string; objectCount?: number }) => Promise<boolean>;
}) {
    const { message } = App.useApp();
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const latestRef = useRef<PosePayload | null>(null);
    const savedSceneRef = useRef<Record<string, unknown> | null>(null);
    const restoredRef = useRef(false);
    const interactedRef = useRef(false);
    const flushRef = useRef<{ id: string; timer: ReturnType<typeof setTimeout>; resolve: () => void; reject: (error: Error) => void } | null>(null);
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const restoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const generatingRef = useRef(false);
    const closingRef = useRef(false);
    const mountedRef = useRef(true);
    const [maximized, setMaximized] = useState(false);
    const [prompt, setPrompt] = useState("");
    const [generating, setGenerating] = useState(false);
    const [closing, setClosing] = useState(false);
    const [restoring, setRestoring] = useState(false);
    const palette = canvasThemes[theme];

    useEffect(() => {
        const stopCanvasShortcut = (event: Event) => event.stopPropagation();
        const events = ["keydown", "keyup", "copy", "paste"] as const;
        events.forEach((type) => document.addEventListener(type, stopCanvasShortcut));
        return () => events.forEach((type) => document.removeEventListener(type, stopCanvasShortcut));
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        let cancelled = false;
        void localforage.getItem<Record<string, unknown>>(storageKey(projectId)).then((scene) => {
            if (!cancelled && scene) savedSceneRef.current = scene;
        }).catch(() => undefined);
        return () => {
            cancelled = true;
            mountedRef.current = false;
            if (restoreTimerRef.current) clearTimeout(restoreTimerRef.current);
            if (flushRef.current) {
                clearTimeout(flushRef.current.timer);
                flushRef.current.resolve();
                flushRef.current = null;
            }
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
                const scene = latestRef.current?.scene;
                if (scene) void localforage.setItem(storageKey(projectId), scene).catch(() => undefined);
            }
        };
    }, [projectId]);

    const post = useCallback((data: Record<string, unknown>) => {
        iframeRef.current?.contentWindow?.postMessage(data, window.location.origin);
    }, []);

    const clearRestoreTimer = useCallback(() => {
        if (restoreTimerRef.current) {
            clearTimeout(restoreTimerRef.current);
            restoreTimerRef.current = null;
        }
    }, []);

    const finishRestore = useCallback((ok: boolean) => {
        clearRestoreTimer();
        setRestoring(false);
        if (!ok) message.warning("上次姿势恢复失败，已使用当前默认姿势");
    }, [clearRestoreTimer, message]);

    const restoreScene = useCallback(async () => {
        if (restoredRef.current) return;
        restoredRef.current = true;
        let scene = savedSceneRef.current;
        if (!scene) {
            scene = await localforage.getItem<Record<string, unknown>>(storageKey(projectId)).catch(() => null);
            if (scene) savedSceneRef.current = scene;
        }
        if (!scene || !mountedRef.current || interactedRef.current) {
            restoredRef.current = false;
            return;
        }
        setRestoring(true);
        clearRestoreTimer();
        // Upstream finishes restore (incl. 600ms reconcile) within ~12s and posts restore_complete; never trap user on a stuck mask.
        restoreTimerRef.current = setTimeout(() => {
            restoreTimerRef.current = null;
            setRestoring(false);
        }, 15000);
        post({ type: "poser3d:restore_scene", scene });
    }, [clearRestoreTimer, post, projectId]);

    useEffect(() => {
        function handleMessage(event: MessageEvent) {
            if (event.origin !== window.location.origin || event.source !== iframeRef.current?.contentWindow) return;
            const type = event.data?.type;
            if (type === "canvas:poser3d-sync") {
                const payload = event.data?.payload as PosePayload | undefined;
                if (!payload || typeof payload.image !== "string") return;
                latestRef.current = payload;
                if (payload.scene) {
                    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
                    saveTimerRef.current = setTimeout(() => {
                        saveTimerRef.current = null;
                        void localforage.setItem(storageKey(projectId), payload.scene).catch(() => undefined);
                    }, 1000);
                }
                return;
            }
            if (type === "poser3d:request_stored_scene") {
                void restoreScene();
                return;
            }
            if (type === "poser3d:request_node_id") {
                post({ type: "poser3d:node_id", node_id: "canvas" });
                return;
            }
            if (type === "poser3d:user_interact") {
                interactedRef.current = true;
                return;
            }
            if (type === "poser3d:restore_complete") {
                finishRestore(event.data?.ok !== false);
                return;
            }
            if (type === "poser3d:flush_done") {
                const pending = flushRef.current;
                if (pending && pending.id === event.data?.request_id) {
                    flushRef.current = null;
                    clearTimeout(pending.timer);
                    if (event.data?.ok === false) {
                        const detail = typeof event.data?.error === "string" && event.data.error ? event.data.error : "请重试";
                        pending.reject(new Error(`姿势画面同步失败：${detail}`.slice(0, 200)));
                    } else {
                        pending.resolve();
                    }
                }
            }
        }
        window.addEventListener("message", handleMessage);
        return () => window.removeEventListener("message", handleMessage);
    }, [finishRestore, post, projectId, restoreScene]);

    const flush = useCallback((timeoutMs = 2000) => new Promise<void>((resolve, reject) => {
        const id = `flush_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const timer = setTimeout(() => {
            if (flushRef.current?.id === id) {
                flushRef.current = null;
                reject(new Error("姿势画面同步超时，请稍后重试"));
            }
        }, timeoutMs);
        flushRef.current = {
            id,
            timer,
            resolve: () => { clearTimeout(timer); resolve(); },
            reject: (error) => { clearTimeout(timer); reject(error); },
        };
        post({ type: "poser3d:flush_sync", request_id: id });
    }), [post]);

    const generate = useCallback(async () => {
        if (generatingRef.current || closingRef.current) return;
        generatingRef.current = true;
        setGenerating(true);
        try {
            await flush();
            if (!mountedRef.current) return;
            const image = latestRef.current?.image;
            if (!image) {
                message.warning("还没有拿到姿势画面，请先拖动一下小人偶或镜头再试");
                return;
            }
            const sceneObjects = (latestRef.current?.scene as { objects?: unknown[] } | undefined)?.objects;
            const objectCount = Array.isArray(sceneObjects) && sceneObjects.length > 0 ? sceneObjects.length : undefined;
            if (await onGenerate({ image, prompt: prompt.trim(), objectCount })) onClose();
        } catch (error) {
            if (mountedRef.current) message.error(error instanceof Error ? error.message : "生成失败");
        } finally {
            generatingRef.current = false;
            setGenerating(false);
        }
    }, [flush, message, onClose, onGenerate, prompt]);

    const close = useCallback(() => {
        if (generatingRef.current || closingRef.current) return;
        closingRef.current = true;
        setClosing(true);
        void flush(800).catch(() => undefined).finally(() => onClose());
    }, [flush, onClose]);

    const sizeLabel = maximized ? "还原" : "最大化";
    const SizeIcon = maximized ? Minimize2 : Maximize2;
    const buttonClass = "grid size-9 cursor-pointer place-items-center rounded-md hover:bg-current/10";

    return (
        <Modal
            open
            centered
            title={<span className="sr-only">摆姿势</span>}
            footer={null}
            closable={false}
            keyboard={false}
            mask={{ closable: false }}
            width={maximized ? "100%" : "94vw"}
            style={{ maxWidth: "none", margin: 0, padding: 0 }}
            styles={{
                header: { margin: 0 },
                container: {
                    padding: 0, overflow: "hidden", background: palette.node.panel, color: palette.node.text,
                    borderRadius: maximized ? 0 : 8, border: maximized ? "none" : `1px solid ${palette.node.stroke}`,
                },
            }}
        >
            <div className={`flex flex-col ${maximized ? "h-dvh" : "h-[94dvh]"}`}>
                <div className="flex h-12 shrink-0 items-center gap-2 px-2">
                    <span className="pl-2 text-sm font-semibold">摆姿势</span>
                    <span className="truncate text-xs" style={{ color: palette.node.muted }}>拖动小人手脚摆姿势，再输入描述生成图片</span>
                    <button type="button" className={`${buttonClass} ml-auto`} aria-label={sizeLabel} title={sizeLabel} onClick={() => setMaximized((current) => !current)}>
                        <SizeIcon size={16} />
                    </button>
                    <button type="button" className={buttonClass} aria-label="关闭" title="关闭" disabled={generating || closing} style={{ opacity: closing ? 0.5 : undefined }} onClick={close}>
                        <X size={16} />
                    </button>
                </div>
                <div className="relative min-h-0 w-full flex-1">
                    <iframe
                        ref={iframeRef}
                        title="摆姿势"
                        src="/poser3d_ui/index.html"
                        className="block h-full w-full border-0"
                        style={{ colorScheme: theme }}
                        onLoad={() => { void restoreScene(); }}
                    />
                    {restoring ? (
                        <div data-testid="pose-restore-mask" className="absolute inset-0 z-10 grid cursor-wait place-items-center" style={{ background: "rgba(0,0,0,0.12)" }}>
                            <span className="rounded-lg px-4 py-2 text-sm shadow-md" style={{ background: palette.node.panel, color: palette.node.text, border: `1px solid ${palette.node.stroke}` }}>正在恢复上次姿势…</span>
                        </div>
                    ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2" style={{ borderColor: palette.node.stroke }}>
                    <input
                        value={prompt}
                        onChange={(event) => setPrompt(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) void generate();
                        }}
                        placeholder="描述人物、服装或场景（可留空）"
                        className="h-9 min-w-0 flex-1 rounded-lg border bg-transparent px-3 text-sm outline-none"
                        style={{ borderColor: palette.node.stroke, color: palette.node.text }}
                    />
                    <button
                        type="button"
                        disabled={generating}
                        onClick={() => void generate()}
                        className="flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-4 text-sm font-medium disabled:opacity-50"
                        style={{ background: palette.toolbar.activeBg, color: palette.toolbar.activeText }}
                    >
                        <Sparkles size={15} />{generating ? "生成中…" : "生成图片"}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
