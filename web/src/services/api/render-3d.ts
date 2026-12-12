import type { SceneObject } from "@/app/(user)/3d/scene";

export async function renderScene(objects: SceneObject[], format: "png" | "mp4" | "blend", token: string, signal: AbortSignal) {
    const response = await fetch("/api/3d/render", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ objects, format }), signal,
    });
    if (!response.ok) {
        const error = await response.json();
        throw new Error(error.msg || "导出失败");
    }
    const file = await response.blob();
    const mime = { png: "image/png", mp4: "video/mp4", blend: "application/octet-stream" }[format];
    if (!file.size || file.type !== mime) throw new Error("渲染文件无效");
    return file;
}
