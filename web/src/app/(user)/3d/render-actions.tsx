import { useEffect, useRef, useState } from "react";
import { App, Button, Dropdown } from "antd";
import { Box, Download, Film, ImageIcon, Square } from "lucide-react";
import { saveAs } from "file-saver";
import { renderScene } from "@/services/api/render-3d";
import { useUserStore } from "@/stores/use-user-store";
import type { SceneObject } from "./scene";

export function RenderActions({ objects }: { objects: SceneObject[] }) {
    const { message } = App.useApp();
    const token = useUserStore((state) => state.token);
    const pending = useRef<AbortController | null>(null);
    const [running, setRunning] = useState(false);
    useEffect(() => () => pending.current?.abort(), [token]);

    async function download(format: "png" | "mp4" | "blend") {
        if (!token || pending.current) return;
        const controller = new AbortController();
        pending.current = controller;
        setRunning(true);
        try {
            const file = await renderScene(objects, format, token, controller.signal);
            if (!controller.signal.aborted) saveAs(file, `场景.${format}`);
        } catch (error) {
            if (!controller.signal.aborted) message.error(error instanceof Error ? error.message : "导出失败");
        } finally {
            pending.current = null;
            setRunning(false);
        }
    }

    if (running) return <Button size="small" icon={<Square size={12} />} onClick={() => pending.current?.abort()}>停止导出</Button>;
    return (
        <Dropdown placement="bottomRight" trigger={["click"]} disabled={!objects.length} menu={{ items: [
            { key: "png", icon: <ImageIcon size={15} />, label: "图片 · PNG", onClick: () => download("png") },
            { key: "mp4", icon: <Film size={15} />, label: "环绕视频 · 10 秒 MP4", onClick: () => download("mp4") },
            { key: "blend", icon: <Box size={15} />, label: "Blender 工程", onClick: () => download("blend") },
        ] }}>
            <Button size="small" disabled={!objects.length} icon={<Download size={14} />}>导出</Button>
        </Dropdown>
    );
}
