export const REFERENCE_COMPRESS_THRESHOLD_BYTES = 20 * 1024 * 1024;
export const REFERENCE_COMPRESS_TARGET_BYTES = 12 * 1024 * 1024;
export const REFERENCE_COMPRESS_MAX_EDGE = 2048;
export const REFERENCE_COMPRESS_JPEG_QUALITY = 0.95;

export type DetailPreservationReport = {
    ok: boolean;
    globalSsim: number;
    minLocalSsim: number;
    minSharpnessRatio: number;
};

export function sortedCompressionOrder(files: Array<{ size: number }>) {
    return files.map((file, index) => ({ size: file.size, index }))
        .sort((a, b) => b.size - a.size || a.index - b.index)
        .map(item => item.index);
}

export function shouldCompressNext(remainingBytes: number) {
    return remainingBytes > REFERENCE_COMPRESS_TARGET_BYTES;
}

function ssimInRegion(a: Uint8Array, b: Uint8Array, width: number, x0: number, y0: number, cw: number, ch: number) {
    const count = cw * ch;
    let sumA = 0, sumB = 0, sumAA = 0, sumBB = 0, sumAB = 0;
    for (let y = y0; y < y0 + ch; y++) {
        const row = y * width;
        for (let x = x0; x < x0 + cw; x++) {
            const va = a[row + x], vb = b[row + x];
            sumA += va; sumB += vb; sumAA += va * va; sumBB += vb * vb; sumAB += va * vb;
        }
    }
    const meanA = sumA / count, meanB = sumB / count;
    const varA = Math.max(0, sumAA / count - meanA * meanA);
    const varB = Math.max(0, sumBB / count - meanB * meanB);
    const cov = sumAB / count - meanA * meanB;
    const c1 = (0.01 * 255) ** 2, c2 = (0.03 * 255) ** 2;
    return ((2 * meanA * meanB + c1) * (2 * cov + c2)) / ((meanA * meanA + meanB * meanB + c1) * (varA + varB + c2));
}

function laplacianEnergy(a: Uint8Array, width: number, x0: number, y0: number, cw: number, ch: number) {
    let sum = 0;
    for (let y = y0 + 1; y < y0 + ch - 1; y++) {
        for (let x = x0 + 1; x < x0 + cw - 1; x++) {
            const i = y * width + x;
            const lap = 4 * a[i] - a[i - 1] - a[i + 1] - a[i - width] - a[i + width];
            sum += lap * lap;
        }
    }
    return sum / Math.max(1, (cw - 2) * (ch - 2));
}

/** 全图分块 SSIM 均值 + 高细节局部块的局部 SSIM 与锐度比，避免平滑背景掩盖小字模糊。 */
export function checkDetailPreservation(orig: Uint8Array, comp: Uint8Array, width: number, height: number): DetailPreservationReport {
    if (width < 32 || height < 32 || orig.length !== width * height || comp.length !== width * height) {
        return { ok: false, globalSsim: 0, minLocalSsim: 0, minSharpnessRatio: 0 };
    }
    const grid = 16;
    let ssimSum = 0, cellCount = 0, minLocalSsim = 1, minSharpnessRatio = 1;
    for (let gy = 0; gy < grid; gy++) {
        for (let gx = 0; gx < grid; gx++) {
            const x = Math.floor(gx * width / grid), y = Math.floor(gy * height / grid);
            const xEnd = Math.floor((gx + 1) * width / grid), yEnd = Math.floor((gy + 1) * height / grid);
            const cw = xEnd - x, ch = yEnd - y;
            const localSsim = ssimInRegion(orig, comp, width, x, y, cw, ch);
            ssimSum += localSsim;
            cellCount += 1;
            minLocalSsim = Math.min(minLocalSsim, localSsim);
            const origLap = laplacianEnergy(orig, width, x, y, cw, ch);
            if (origLap > 0.5) {
                const compLap = laplacianEnergy(comp, width, x, y, cw, ch);
                minSharpnessRatio = Math.min(minSharpnessRatio, compLap / origLap);
            }
        }
    }
    const globalSsim = ssimSum / Math.max(1, cellCount);
    return { ok: globalSsim >= 0.97 && minLocalSsim >= 0.95 && minSharpnessRatio >= 0.85, globalSsim, minLocalSsim, minSharpnessRatio };
}

const compressedFileCache = new Map<string, Promise<File | null>>();
const MAX_CACHE_ENTRIES = 16;

/** 非 HTTPS / 非 localhost（如 http://内网IP）下 crypto.subtle 为 undefined，退回纯 JS 64 位双通道 FNV 哈希。 */
export function fallbackContentHash(bytes: Uint8Array) {
    let h1 = 0x811c9dc5, h2 = 0x811c9dc5 ^ 0x9e3779b9;
    for (let i = 0; i < bytes.length; i++) {
        h1 = Math.imul(h1 ^ bytes[i], 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ bytes[i], 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export async function imageCacheKey(file: Pick<File, "size" | "arrayBuffer">) {
    const buf = await file.arrayBuffer();
    if (globalThis.crypto?.subtle) {
        const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
        return `${file.size}:${Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("")}`;
    }
    return `${file.size}:${fallbackContentHash(new Uint8Array(buf))}`;
}

function drawToCanvas(bitmap: ImageBitmap, width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("浏览器不支持图片处理画布");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
    return { canvas, ctx };
}

function toGray(data: Uint8ClampedArray) {
    const gray = new Uint8Array(data.length / 4);
    for (let i = 0, j = 0; i < data.length; i += 4, j++) gray[j] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    return gray;
}

async function encodeAndVerify(bitmap: ImageBitmap, width: number, height: number, mime: string, quality: number) {
    const { canvas, ctx } = drawToCanvas(bitmap, width, height);
    const origData = ctx.getImageData(0, 0, width, height).data;
    let hasAlpha = false;
    for (let i = 3; i < origData.length; i += 4) {
        if (origData[i] < 255) { hasAlpha = true; break; }
    }
    const useMime = mime === "image/png" || hasAlpha ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, useMime, quality));
    if (!blob) return null;
    const compBitmap = await createImageBitmap(blob);
    const compDrawn = drawToCanvas(compBitmap, width, height);
    compBitmap.close();
    const compData = compDrawn.ctx.getImageData(0, 0, width, height).data;
    let alphaDiffSum = 0, bigAlphaDiff = 0;
    const pixelCount = width * height;
    for (let i = 3; i < origData.length; i += 4) {
        const diff = Math.abs(origData[i] - compData[i]);
        alphaDiffSum += diff;
        if (diff > 16) bigAlphaDiff += 1;
    }
    const alphaOk = hasAlpha ? alphaDiffSum / pixelCount <= 0.5 && bigAlphaDiff / pixelCount <= 0.001 : true;
    const detail = checkDetailPreservation(toGray(origData), toGray(compData), width, height);
    return { blob, ok: alphaOk && detail.ok };
}

async function compressOneFile(file: File): Promise<File | null> {
    if (file.type === "image/gif" || file.type === "image/svg+xml") return null;
    let bitmap: ImageBitmap;
    try { bitmap = await createImageBitmap(file); } catch { return null; }
    try {
        const scale = Math.min(1, REFERENCE_COMPRESS_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const first = await encodeAndVerify(bitmap, width, height, "image/jpeg", REFERENCE_COMPRESS_JPEG_QUALITY);
        let chosen = first?.ok ? first : null;
        if (!chosen || chosen.blob.size >= file.size) {
            const secondScale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
            const second = await encodeAndVerify(bitmap, Math.max(1, Math.round(bitmap.width * secondScale)), Math.max(1, Math.round(bitmap.height * secondScale)), "image/jpeg", 0.98);
            if (second?.ok && (!chosen || second.blob.size < chosen.blob.size)) chosen = second;
        }
        if (!chosen || chosen.blob.size >= file.size) return null;
        const name = chosen.blob.type === "image/png"
            ? file.name.replace(/\.(?:jpe?g|webp|png)$/i, "") + ".png"
            : file.name.replace(/\.(?:png|webp|jpe?g)$/i, "") + ".jpg";
        return new File([chosen.blob], name || (chosen.blob.type === "image/png" ? "reference.png" : "reference.jpg"), { type: chosen.blob.type });
    } finally {
        bitmap.close();
    }
}

async function compressCached(file: File): Promise<File | null> {
    const key = await imageCacheKey(file);
    let pending = compressedFileCache.get(key);
    if (!pending) {
        pending = compressOneFile(file);
        compressedFileCache.set(key, pending);
        if (compressedFileCache.size > MAX_CACHE_ENTRIES) {
            const oldest = compressedFileCache.keys().next().value;
            if (oldest !== undefined) compressedFileCache.delete(oldest);
        }
    }
    return pending;
}

/** 仅处理 FormData 中的参考图 `image` 字段；≤20 MiB 原样透传，>20 MiB 从大到小压到达标即停，细节不达标退回原图。 */
export async function compressOversizedImageFormData(formData: FormData): Promise<FormData> {
    const entries: Array<[string, FormDataEntryValue]> = [];
    const files: File[] = [];
    for (const pair of formData.entries()) {
        const [key, value] = pair as [string, FormDataEntryValue];
        entries.push([key, value]);
        if (key === "image" && typeof value !== "string" && value instanceof Blob) files.push(value as File);
    }
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    if (files.length === 0 || totalBytes <= REFERENCE_COMPRESS_THRESHOLD_BYTES) return formData;

    const replacements = new Map<File, File>();
    let currentTotal = totalBytes;
    for (const index of sortedCompressionOrder(files)) {
        if (!shouldCompressNext(currentTotal)) break;
        const file = files[index];
        const compressed = await compressCached(file);
        if (compressed && compressed.size < file.size) {
            replacements.set(file, compressed);
            currentTotal += compressed.size - file.size;
        }
    }
    if (!replacements.size) return formData;
    const next = new FormData();
    for (const [key, value] of entries) {
        if (typeof value !== "string" && replacements.has(value as File)) next.append(key, replacements.get(value as File)!);
        else next.append(key, value);
    }
    return next;
}
