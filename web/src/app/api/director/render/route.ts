import { spawn } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseShots, type Shot } from "@/app/(user)/3d/storyboard";

export const maxDuration = 300;
const sizes = ["1280x720", "1920x1080", "1080x1080", "1080x1920"];
let busy = false;

function fail(msg: string, status: number) {
    return Response.json({ code: 1, data: null, msg }, { status });
}

function jpeg(value: unknown) {
    const prefix = "data:image/jpeg;base64,";
    if (typeof value !== "string" || !value.startsWith(prefix)) throw new Error("图片格式无效");
    const base64 = value.slice(prefix.length);
    const data = Buffer.from(base64, "base64");
    if (data.length > 2 * 1024 * 1024 || data.toString("base64") !== base64 || data.readUIntBE(0, 3) !== 0xffd8ff || data.readUInt16BE(data.length - 2) !== 0xffd9) {
        throw new Error("图片格式或大小无效");
    }
    return data;
}

function filter(shot: Shot, index: number, width: number, height: number) {
    const frames = shot.seconds * 25;
    const progress = `((on+${(shot.offset ?? 0) * 25})/${(shot.duration ?? shot.seconds) * 25 - 1})`;
    const zoom = { still: "1", in: `1+0.15*${progress}`, out: `1.15-0.15*${progress}`, left: "1.15", right: "1.15" }[shot.motion];
    const pan = shot.motion === "left" ? progress : shot.motion === "right" ? `(1-${progress})` : "0.5";
    const filters = [
        `scale=${width * 2}:${height * 2}:force_original_aspect_ratio=decrease,format=yuv444p`,
        `pad=${width * 2}:${height * 2}:(ow-iw)/2:(oh-ih)/2:white,setsar=1`,
        `zoompan=z=${zoom}:x=(iw-iw/zoom)*${pan}:y=(ih-ih/zoom)/2:d=${frames}:s=${width}x${height}:fps=25`,
    ];
    if (shot.caption) {
        const size = Math.round(Math.min(Math.min(width, height) * 0.05, width * 0.88 / Array.from(shot.caption).length));
        const padding = Math.round(size * 0.3);
        filters.push(`drawtext=fontfile=font.ttc:textfile=${index}.txt:expansion=none:fontsize=${size}:fontcolor=white:box=1:boxcolor=black@0.68:boxborderw=${padding}:x=(w-tw)/2:y=h*0.93-th-${padding}`);
    }
    return `[${index}:v]${filters.join(",")}[v${index}]`;
}

async function encode(folder: string, shots: Shot[], width: number, height: number, signal: AbortSignal, progress: (frame: number) => void) {
    const inputs = shots.flatMap(shot => ["-protocol_whitelist", "file", "-f", "image2", "-pattern_type", "none", "-c:v", "mjpeg", "-max_pixels", "16777216", "-threads", "1", "-i", `${shot.image}.jpg`]);
    const filters = shots.map((shot, index) => filter(shot, index, width, height));
    filters.push(shots.map((_, index) => `[v${index}]`).join("") + `concat=n=${shots.length}:v=1:a=0,format=yuv420p[out]`);
    signal.throwIfAborted();
    const encoder = spawn(process.env.FFMPEG_PATH || "ffmpeg", [
        "-nostdin", "-loglevel", "error", "-xerror", "-stats_period", "0.25", "-progress", "pipe:1", ...inputs,
        "-filter_complex_threads", "2", "-filter_complex", filters.join(";"), "-map", "[out]", "-an", "-r", "25",
        "-c:v", "libx264", "-threads", "4", "-preset", "veryfast", "-crf", "19", "-maxrate", "9M", "-bufsize", "18M", "-movflags", "+faststart", "film.mp4",
    ], { cwd: folder, windowsHide: true, signal, killSignal: "SIGKILL" });
    let frames = 0;
    let errors = "";
    encoder.stderr.on("data", chunk => { errors = (errors + chunk).slice(-500); });
    createInterface({ input: encoder.stdout }).on("line", line => {
        if (!line.startsWith("frame=") || signal.aborted) return;
        const next = Number(line.slice(6));
        if (next > frames) progress(frames = next);
    });
    const exit = await new Promise<number | null>(resolve => {
        encoder.on("error", error => { errors = error.message; });
        encoder.once("close", resolve);
    });
    signal.throwIfAborted();
    if (exit !== 0 || frames !== shots.reduce((total, shot) => total + shot.seconds * 25, 0)) throw new Error(errors || "视频帧数不完整");
    const bytes = await readFile(join(folder, "film.mp4"), { signal });
    if (bytes.toString("ascii", 4, 8) !== "ftyp") throw new Error("无效视频");
    return bytes;
}

export async function POST(request: Request) {
    const authorization = request.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) return fail("请先登录", 401);
    const base = process.env.API_BASE_URL || "http://127.0.0.1:8080";
    try {
        const response = await fetch(`${base.replace(/\/$/, "")}/api/auth/me`, {
            headers: { authorization }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
        });
        const user = await response.json();
        if (!response.ok || user.code !== 0 || !user.data?.id || !["admin", "user"].includes(user.data.role)) return fail("请重新登录", 401);
        if (user.data.role !== "admin" || process.env.NODE_ENV !== "development") return fail("分镜渲染仅供开发环境管理员试用", 403);
    } catch {
        return fail("暂时无法验证登录状态", 503);
    }
    const size = Number(request.headers.get("content-length"));
    if (!Number.isSafeInteger(size) || size <= 0 || size > 17 * 1024 * 1024) return fail("分镜请求大小无效", 413);
    let images: Buffer[], shots: Shot[], width: number, height: number;
    try {
        const body = await request.json();
        ({ width, height } = body);
        if (!Number.isInteger(width) || !Number.isInteger(height) || !sizes.includes(`${width}x${height}`)) return fail("不支持该尺寸", 400);
        if (!Array.isArray(body.images) || !body.images.length || body.images.length > 6) return fail("请选择 1 至 6 张图片", 400);
        images = body.images.map(jpeg);
        shots = parseShots(body.shots, images.length);
    } catch {
        return fail("分镜或图片格式无效，每张 JPEG 不得超过 2 MB", 400);
    }
    if (busy) return fail("已有视频正在导出，请稍后重试", 429);
    busy = true;
    const cancel = new AbortController();
    const signal = AbortSignal.any([request.signal, cancel.signal, AbortSignal.timeout(280000)]);
    const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
            let folder: string | undefined;
            const send = (event: object) => controller.enqueue(Buffer.from(JSON.stringify(event) + "\n"));
            try {
                folder = await mkdtemp(join(tmpdir(), "canvas-director-"));
                for (const [index, image] of images.entries()) await writeFile(join(folder, `${index}.jpg`), image, { signal });
                if (shots.some(shot => shot.caption)) {
                    const font = process.env.DIRECTOR_FONT || (process.platform === "win32" ? "C:/Windows/Fonts/msyh.ttc" : "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc");
                    await copyFile(font, join(folder, "font.ttc"));
                    for (const [index, shot] of shots.entries()) if (shot.caption) await writeFile(join(folder, `${index}.txt`), shot.caption, { signal });
                }
                const progress = (frames: number) => send({ frames });
                const bytes = await encode(folder, shots, width, height, signal, progress);
                send({ bytes: bytes.length });
                controller.enqueue(bytes);
            } catch (error) {
                if (!cancel.signal.aborted && !request.signal.aborted) {
                    console.error("Director render failed", error instanceof Error ? error.message.slice(-500) : error);
                    send({ error: signal.aborted ? "视频导出超时" : "合成失败，请检查图片、FFmpeg 和字幕字体" });
                }
            } finally {
                busy = false;
                if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 2 });
                if (!cancel.signal.aborted) controller.close();
            }
        },
        cancel() { cancel.abort(); },
    });
    return new Response(stream, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}
