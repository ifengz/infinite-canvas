import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { parseScene } from "@/app/(user)/3d/scene";
import { MAX_PLAN_BYTES, parsePlan } from "@/app/(user)/3d/code-film";
import { presets } from "@/app/(user)/3d/storyboard";

export const maxDuration = 300;
const formats = { png: "image/png", mp4: "video/mp4", blend: "application/octet-stream" };
const maxDirectorRequest = MAX_PLAN_BYTES + 128;
let busy = false;

function fail(msg: string, status: number) {
    return Response.json({ code: 1, data: null, msg }, { status });
}

export async function POST(request: Request) {
    const authorization = request.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) return fail("请先登录", 401);
    const base = process.env.API_BASE_URL || "http://127.0.0.1:8080";
    let director = false;
    try {
        const response = await fetch(`${base.replace(/\/$/, "")}/api/auth/me`, {
            headers: { authorization }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
        });
        const user = await response.json();
        if (!response.ok || user.code !== 0 || !user.data?.id || !["admin", "user"].includes(user.data.role)) return fail("请重新登录", 401);
        director = user.data.role === "admin" && process.env.NODE_ENV === "development";
    } catch {
        return fail("暂时无法验证登录状态", 503);
    }
    const size = Number(request.headers.get("content-length"));
    if (!Number.isSafeInteger(size) || size <= 0 || size > (director ? maxDirectorRequest : 65536)) return fail("场景请求大小无效", 413);
    let objects, format: keyof typeof formats;
    let script = "render-scene.py";
    try {
        const body = await request.json();
        if (typeof body.format !== "string" || !Object.hasOwn(formats, body.format)) return fail("不支持此格式", 400);
        format = body.format;
        if (Object.hasOwn(body, "plan")) {
            if (!director) return fail("场景渲染仅供开发环境管理员试用", 403);
            const { width, height } = body;
            if (format === "mp4" || !presets.some(item => item.width === width && item.height === height)) return fail("不支持此输出规格", 400);
            objects = { ...parsePlan(body.plan), width, height };
            script = "render-director.py";
        } else {
            if (size > 65536) return fail("场景请求大小无效", 413);
            objects = parseScene(body.objects);
            if (!objects.length) return fail("请先添加对象", 400);
        }
    } catch {
        return fail("场景格式无效", 400);
    }
    const python = process.env.BLENDER_PYTHON || (process.env.NODE_ENV === "development" && resolve("../data/blender-5", process.platform === "win32" ? "Scripts/python.exe" : "bin/python"));
    if (!python) return fail("服务器尚未配置 Blender 渲染环境", 503);
    if (busy) return fail("已有渲染任务，请稍后重试", 429);
    busy = true;
    let folder: string | undefined;
    try {
        folder = await mkdtemp(join(tmpdir(), "canvas-render-"));
        const source = join(folder, "scene.json");
        const output = join(folder, `scene.${format}`);
        await writeFile(source, JSON.stringify(objects));
        await promisify(execFile)(python, ["-I", resolve("scripts", script), source, output], {
            cwd: folder, timeout: 280000, windowsHide: true, signal: request.signal, maxBuffer: 4194304,
        });
        const bytes = await readFile(output);
        if (!bytes.length) return fail("渲染未生成文件", 500);
        return new Response(bytes, { headers: { "Content-Type": formats[format], "Cache-Control": "no-store", "Content-Disposition": `attachment; filename=scene.${format}` } });
    } catch (error) {
        const reason = error as NodeJS.ErrnoException & { killed?: boolean };
        console.error("Blender render failed", reason.code, reason.message.slice(-500));
        return fail(reason.killed ? "渲染超时或已取消" : "Blender 导出失败，请检查渲染环境", 500);
    } finally {
        busy = false;
        if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 2 });
    }
}
