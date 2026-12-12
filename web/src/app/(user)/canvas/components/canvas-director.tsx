"use client";

import { Modal } from "antd";
import { Maximize2, Minimize2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { canvasThemes } from "@/lib/canvas-theme";
import type { CanvasDirectorCapture, CanvasDirectorPanorama, CanvasDirectorVideo } from "../types";

type PanoramaRemoval = Pick<CanvasDirectorPanorama, "edgeId" | "sourceNodeId">;
type DirectorCapturePayload = { dataUrl?: unknown; fileName?: unknown } | null | undefined;

export function CanvasDirector({
    nodeId,
    project,
    panoramas,
    theme,
    onClose,
    onProjectChange,
    onPanoramaRemoved,
    onCapturesSent,
    onVideoSent,
}: {
    nodeId: string;
    project: unknown;
    panoramas: CanvasDirectorPanorama[];
    theme: "light" | "dark";
    onClose: () => void;
    onProjectChange: (project: unknown) => void;
    onPanoramaRemoved: (payload: PanoramaRemoval) => void;
    onCapturesSent: (nodeId: string, captures: CanvasDirectorCapture[]) => void;
    onVideoSent: (nodeId: string, video: CanvasDirectorVideo) => void;
}) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const projectRef = useRef(project);
    const themeRef = useRef(theme);
    const sessionSentRef = useRef(false);
    const [ready, setReady] = useState(false);
    const [actions, setActions] = useState<Element | null>(null);
    const [maximized, setMaximized] = useState(false);
    const palette = canvasThemes[theme];

    useEffect(() => {
        const stopCanvasShortcut = (event: Event) => event.stopPropagation();
        const events = ["keydown", "keyup", "copy", "paste"] as const;
        events.forEach((type) => document.addEventListener(type, stopCanvasShortcut));
        return () => events.forEach((type) => document.removeEventListener(type, stopCanvasShortcut));
    }, []);

    useEffect(() => {
        projectRef.current = project;
    }, [project]);

    useEffect(() => {
        themeRef.current = theme;
    }, [theme]);

    const postToDesk = useCallback((type: string, payload: unknown) => {
        iframeRef.current?.contentWindow?.postMessage({ type, payload }, window.location.origin);
    }, []);

    useEffect(() => {
        function handleMessage(event: MessageEvent) {
            if (event.origin !== window.location.origin || event.source !== iframeRef.current?.contentWindow) return;

            const type = event.data?.type;
            if (type === "storyai:director-ready") {
                setActions(iframeRef.current?.contentDocument?.querySelector(".top-bar-actions") ?? null);
                setReady(true);
                return;
            }

            if (type === "storyai:director-close") {
                onClose();
                return;
            }

            if (type === "storyai:director-project-changed") {
                const nextProject = event.data?.payload?.project;
                if (nextProject && typeof nextProject === "object" && !Array.isArray(nextProject)) onProjectChange(nextProject);
                return;
            }

            if (type === "storyai:director-panorama-removed") {
                const edgeId = typeof event.data?.payload?.edgeId === "string" ? event.data.payload.edgeId.trim() : "";
                const sourceNodeId = typeof event.data?.payload?.sourceNodeId === "string" ? event.data.payload.sourceNodeId.trim() : "";
                if (edgeId && sourceNodeId) onPanoramaRemoved({ edgeId, sourceNodeId });
                return;
            }

            if (type === "storyai:director-captures-sent") {
                const captures = Array.isArray(event.data?.payload?.captures)
                    ? event.data.payload.captures
                        .filter((capture: DirectorCapturePayload): capture is { dataUrl: string; fileName?: unknown } => typeof capture?.dataUrl === "string" && capture.dataUrl.startsWith("data:image/"))
                        .map((capture: { dataUrl: string; fileName?: unknown }, index: number) => ({ dataUrl: capture.dataUrl, fileName: typeof capture.fileName === "string" && capture.fileName.trim() ? capture.fileName.trim() : "导演台截图-" + (index + 1) + ".png" }))
                    : [];
                if (captures.length) void onCapturesSent(nodeId, captures);
                return;
            }

            if (type === "storyai:director-video-sent") {
                const blob = event.data?.payload?.blob;
                if (!(blob instanceof Blob) || !blob.size || !blob.type.startsWith("video/mp4")) return;
                const fileName = typeof event.data?.payload?.fileName === "string" && event.data.payload.fileName.trim()
                    ? event.data.payload.fileName.trim()
                    : "导演台视频.mp4";
                const width = Number(event.data?.payload?.width);
                const height = Number(event.data?.payload?.height);
                const durationSeconds = Number(event.data?.payload?.durationSeconds);
                void onVideoSent(nodeId, {
                    blob,
                    fileName,
                    width: Number.isFinite(width) && width > 0 ? width : 1280,
                    height: Number.isFinite(height) && height > 0 ? height : 720,
                    durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : 0,
                });
                return;
            }
        }

        window.addEventListener("message", handleMessage);
        return () => window.removeEventListener("message", handleMessage);
    }, [nodeId, onCapturesSent, onClose, onPanoramaRemoved, onProjectChange, onVideoSent]);

    useEffect(() => {
        if (!ready || sessionSentRef.current) return;
        sessionSentRef.current = true;
        postToDesk("storyai:director-session", {
            instanceId: nodeId,
            theme: themeRef.current,
            project: projectRef.current,
        });
    }, [nodeId, postToDesk, ready]);

    useEffect(() => {
        if (!ready || !sessionSentRef.current) return;
        postToDesk("storyai:director-panoramas", { panoramas });
    }, [panoramas, postToDesk, ready]);

    const sizeLabel = maximized ? "还原" : "最大化";
    const SizeIcon = maximized ? Minimize2 : Maximize2;
    const toggleSize = () => setMaximized((current) => !current);
    const buttonClass = "grid size-9 cursor-pointer place-items-center rounded-md hover:bg-current/10";

    return (
        <Modal
            open
            centered
            title={<span className="sr-only">3D 导演台</span>}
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
            <div className={`@container flex flex-col ${maximized ? "h-dvh" : "h-[94dvh]"}`}>
                <div className={`flex justify-end gap-1 px-1 ${actions ? "@min-[921px]:hidden" : ""}`}>
                    <button type="button" className={buttonClass} aria-label={sizeLabel} title={sizeLabel} onClick={toggleSize}>
                        <SizeIcon size={16} />
                    </button>
                    <button type="button" className={buttonClass} aria-label="关闭" title="关闭" onClick={onClose}>
                        <X size={16} />
                    </button>
                </div>
                <iframe ref={iframeRef} title="3D导演台" src="/director/index.html" className="block min-h-0 w-full flex-1 border-0" />
            </div>
            {actions && createPortal(
                <button type="button" className="top-bar-action-button" style={{ order: -1 }} aria-label={sizeLabel} title={sizeLabel} onClick={toggleSize}>
                    <SizeIcon size={16} strokeWidth={1.8} />
                </button>,
                actions,
            )}
        </Modal>
    );
}
