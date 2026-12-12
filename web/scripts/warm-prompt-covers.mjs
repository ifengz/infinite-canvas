import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import sharp from "sharp";

const root = fileURLToPath(new URL("../public/prompt-thumbs/", import.meta.url));
const sources = new Map();
const refresh = process.argv.includes("--refresh");
const api = new URL("/api/prompts", process.env.API_BASE_URL || "http://127.0.0.1:8080");
if (!["localhost", "127.0.0.1", "[::1]"].includes(api.hostname)) throw Error("Expected local API");
for (let page = 1, seen = 0; ; page++) {
    api.search = new URLSearchParams({ page, pageSize: 500 });
    const response = await fetch(api, { signal: AbortSignal.timeout(30000) });
    const { code, data } = await response.json();
    if (!response.ok || code !== 0 || !Array.isArray(data?.items) || !Number.isInteger(data.total)) throw Error("Invalid prompt list");
    for (const { coverUrl } of data.items) {
        const match = /^https:\/\/raw\.githubusercontent\.com\/([\w-]+\/[\w.-]+\/[\w-]+\/(?:[\w-]+\/)*[\w-]+\.(?:webp|png|jpe?g))$/i.exec(coverUrl.replaceAll("/./", "/"));
        if (match && !match[1].includes("..")) sources.set(match[1], coverUrl);
    }
    seen += data.items.length;
    if (seen >= data.total) break;
    if (!data.items.length) throw Error("Incomplete prompt list");
}

async function cached(path) {
    try {
        return (await stat(path)).size > 0;
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return false;
    }
}

async function warm(key, url) {
    const directory = join(root, key);
    const sizes = [128, 512];
    if (!refresh && await cached(join(directory, "128.webp")) && await cached(join(directory, "512.webp"))) return;
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw Error("HTTP " + response.status);
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > 32 * 1024 * 1024) throw Error("Image too large");
        chunks.push(chunk);
    }
    let input = Buffer.concat(chunks);
    if (input.toString("ascii", 4, 12) === "ftypisom") {
        const temp = await mkdtemp(join(tmpdir(), "prompt-cover-"));
        try {
            const video = join(temp, "cover.mp4");
            await writeFile(video, input);
            input = execFileSync("ffmpeg", [
                "-loglevel", "error", "-protocol_whitelist", "file", "-f", "mov", "-i", video,
                "-frames:v", "1", "-vf", "scale=512:512:force_original_aspect_ratio=decrease",
                "-f", "image2pipe", "-vcodec", "png", "pipe:1",
            ], { timeout: 15000, maxBuffer: 4194304 });
        } finally {
            await rm(temp, { recursive: true });
        }
    }
    const image = sharp(input, { limitInputPixels: 24000000 }).rotate();
    await mkdir(directory, { recursive: true });
    for (const size of sizes) {
        const path = join(directory, size + ".webp");
        const temp = path + "." + process.pid + ".tmp";
        const thumbnail = await image.clone().resize(size, size, { fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
        await writeFile(temp, thumbnail);
        await rename(temp, path);
    }
}

const queue = sources.entries();
let completed = 0;
console.log("Unique covers:", sources.size);
await Promise.all(Array.from({ length: 6 }, async () => {
    for (const [key, url] of queue) {
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                await warm(key, url);
                completed++;
                if (completed % 50 === 0) console.log("Ready:", completed);
                break;
            } catch (error) {
                if (attempt === 3) console.error(key, error.message);
            }
        }
    }
}));
console.log({ completed, failed: sources.size - completed });
if (completed !== sources.size) process.exitCode = 1;
