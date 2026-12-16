import type { ReferenceImage } from "@/types/image";
import type { Asset, ImageAsset } from "@/stores/use-asset-store";

export function formatBytes(bytes: number) {
    if (!Number.isFinite(bytes) || bytes <= 0) {
        return "";
    }
    const units = ["B", "KB", "MB", "GB"];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
        value /= 1024;
        unitIndex += 1;
    }
    return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}

export function formatDuration(ms: number) {
    const value = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(value / 60);
    const seconds = value % 60;
    return minutes ? `${minutes}分${String(seconds).padStart(2, "0")}秒` : `${seconds}秒`;
}

export function getDataUrlByteSize(dataUrl: string) {
    const base64 = dataUrl.split(",", 2)[1];
    if (!base64) {
        return 0;
    }
    const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
    return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export function readFileAsDataUrl(file: File, errorMessage = "读取图片失败") {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error(errorMessage));
        reader.readAsDataURL(file);
    });
}

export const MAX_IMPORTED_IMAGE_BYTES = 32 * 1024 * 1024;
export const clearedImageOrigin = { sourceUrl: undefined, sourceImageUrl: undefined, screenshotHash: undefined };

type ImageOrigin = { screenshotHash?: string; sourceUrl?: string; sourceImageUrl?: string };

export function matchesImageImport(current: ImageOrigin, incoming: ImageOrigin, samePosition: boolean) {
    if (incoming.screenshotHash) return current.screenshotHash === incoming.screenshotHash;
    return samePosition && !!incoming.sourceImageUrl && current.sourceImageUrl === incoming.sourceImageUrl && current.sourceUrl === incoming.sourceUrl;
}

export function safeWebUrl(value: unknown) {
    if (typeof value !== "string" || !/^https?:\/\/[^\s\\]+$/i.test(value) || !URL.canParse(value)) return;
    const url = new URL(value);
    if (!url.username && !url.password) return url.href;
}

export function clipboardSourceUrl(html: string) {
    const header = html.slice(0, Math.max(0, html.indexOf("<")));
    return safeWebUrl(header.match(/^SourceURL:([^\r\n]+)/im)?.[1].trim());
}

export function webSource(metadata?: { sourceUrl?: unknown; sourceImageUrl?: unknown } | Record<string, unknown>) {
    return { sourceUrl: safeWebUrl(metadata?.sourceUrl), sourceImageUrl: safeWebUrl(metadata?.sourceImageUrl) };
}

export function editedAssetOrigin(asset: Asset | null, values: { kind: Asset["kind"]; content?: string; source?: string }, image: ImageAsset["data"] | null) {
    const source = values.source?.trim();
    const metadata = asset?.metadata || { source: "manual" };
    const replaced = asset && (asset.kind !== values.kind
        || (asset.kind === "text" && asset.data.content.trim() !== values.content?.trim())
        || (asset.kind === "image" && (!image || image.storageKey !== asset.data.storageKey || image.dataUrl !== asset.data.dataUrl)));
    if (!replaced || metadata.source !== "canvas") return { source, metadata };
    const { sourceUrl, sourceImageUrl } = webSource(metadata);
    const url = sourceUrl || sourceImageUrl;
    const automatic = url ? new URL(url).hostname : "剪贴板截图";
    return {
        source: source === automatic || source === "Canvas" ? "手动添加" : source,
        metadata: { ...metadata, ...clearedImageOrigin, nodeId: undefined, prompt: undefined, source: "manual" },
    };
}

export function readImageMeta(dataUrl: string) {
    return new Promise<{ width: number; height: number; mimeType: string }>((resolve) => {
        const image = new Image();
        const timer = setTimeout(done, 3000);
        function done() {
            clearTimeout(timer);
            resolve({ width: image.naturalWidth || 1024, height: image.naturalHeight || 1024, mimeType: dataUrl.match(/^data:([^;]+)/)?.[1] || "image/png" });
        }
        image.onload = done;
        image.onerror = done;
        // 远程 URL 走代理；dataUrl/blob 直接用。动态 require 避免循环依赖。
        if (dataUrl.startsWith("data:") || dataUrl.startsWith("blob:") || !/^https?:/i.test(dataUrl)) {
            image.src = dataUrl;
        } else {
            import("@/services/image-storage").then(({ getProxyUrl }) => { image.src = getProxyUrl(dataUrl); }).catch(() => { image.src = dataUrl; });
        }
    });
}

function detectImageFileType(bytes: Uint8Array) {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return { mimeType: "image/jpeg", extension: ".jpg" };
    }
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
        return { mimeType: "image/png", extension: ".png" };
    }
    if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
        return { mimeType: "image/webp", extension: ".webp" };
    }
    return null;
}

export function imageMime(value: unknown) {
    if (typeof value !== "string") return "";
    const match = /^(?:(?:data:)?image\/([a-z0-9][a-z0-9.+-]*)|(png|jpe?g|webp|gif|svg))(?:[;,]|$)/i.exec(value.trim());
    if (!match) return "";
    return "image/" + (match[1] || match[2]).toLowerCase().replace(/^jpg$/, "jpeg").replace(/^svg$/, "svg+xml");
}

export function detectedImageMime(bytes: Uint8Array) {
    const raster = detectImageFileType(bytes);
    if (raster) return raster.mimeType;
    const head = new TextDecoder().decode(bytes.subarray(0, 64));
    if (/^GIF8[79]a/.test(head)) return "image/gif";
    if (/^\s*(?:<|$)/.test(head)) {
        const root = new DOMParser().parseFromString(new TextDecoder().decode(bytes), "application/xml").documentElement;
        if (root.localName === "svg" && root.namespaceURI === "http://www.w3.org/2000/svg") return "image/svg+xml";
    }
    return "";
}

function imageFilename(name: string | undefined, extension: string) {
    const filename = name?.trim() || "reference";
    return `${filename.replace(/\.[^./\\]+$/, "") || "reference"}${extension}`;
}

export function dataUrlToFile(image: ReferenceImage) {
    const [header, content] = image.dataUrl.split(",", 2);
    const mimeType = header.match(/data:(.*?);base64/)?.[1] || image.type || "image/png";
    const binary = atob(content || "");
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    const detected = detectImageFileType(bytes);
    return new File([bytes], detected ? imageFilename(image.name, detected.extension) : image.name || "reference.png", { type: detected?.mimeType || mimeType });
}
