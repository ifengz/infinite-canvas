import type { Shot } from "@/app/(user)/3d/storyboard";
import type { Plan } from "@/app/(user)/3d/code-film";
import { useUserStore } from "@/stores/use-user-store";

export async function renderSpace(plan: Plan, format: "png" | "blend" | "mp4", width: number, height: number, signal: AbortSignal) {
    const token = useUserStore.getState().token;
    if (!token) throw new Error("请先登录");
    const response = await fetch("/api/3d/render", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ plan, format, width, height }), signal,
    });
    if (!response.ok) throw new Error((await response.json()).msg || "渲染失败");
    const file = await response.blob();
    const mime = { png: "image/png", blend: "application/octet-stream", mp4: "video/mp4" };
    if (!file.size || file.type !== mime[format]) throw new Error("场景输出无效");
    return file;
}

export async function renderDirector(film: { images: string[]; shots: Shot[] }, width: number, height: number, onProgress: (frames: number) => void, signal: AbortSignal): Promise<Blob> {
    const token = useUserStore.getState().token;
    if (!token) throw new Error("请先登录");
    const response = await fetch("/api/director/render", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...film, width, height }), signal,
    });
    if (!response.ok) throw new Error((await response.json()).msg || "视频导出失败");
    if (!response.body || response.headers.get("content-type") !== "application/octet-stream") throw new Error("导出响应无效");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let line = "";
    let size = 0;
    const parts: BlobPart[] = [];
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            let offset = 0;
            while (!size && offset < value.length) {
                const end = value.indexOf(10, offset);
                line += decoder.decode(value.subarray(offset, end < 0 ? value.length : end), { stream: end < 0 });
                if (line.length > 1024) throw new Error("导出响应无效");
                offset = end < 0 ? value.length : end + 1;
                if (end < 0) break;
                const event = JSON.parse(line);
                line = "";
                if (event.error) throw new Error(event.error);
                if (Number.isInteger(event.frames) && event.frames > 0) onProgress(event.frames);
                else if (Number.isInteger(event.bytes) && event.bytes > 0) size = event.bytes;
                else throw new Error("导出响应无效");
            }
            if (size && offset < value.length) parts.push(value.slice(offset));
        }
        const video = new Blob(parts, { type: "video/mp4" });
        if (!size || video.size !== size || await video.slice(4, 8).text() !== "ftyp") throw new Error("导出文件不完整");
        return video;
    } finally {
        await reader.cancel();
    }
}
