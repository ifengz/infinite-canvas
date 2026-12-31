"use client";

import { deleteStoredImages, getProxyUrl, imageToDataUrl, uploadImage } from "@/services/image-storage";
import { useUserStore } from "@/stores/use-user-store";
import type { ReferenceImage } from "@/types/image";
import type { CanvasNodeData } from "../types";

export type ImageCropRect = {
    x: number;
    y: number;
    width: number;
    height: number;
};

export type ImageAngleTransform = {
    horizontalAngle: number;
    pitchAngle: number;
    cameraDistance: number;
    wideAngle: boolean;
};

export type ImageUpscaleAlgorithm = "nearest" | "bilinear" | "high";

export const MAX_UPSCALE_LONG_EDGE = 4096;

export type ImageUpscaleParams = {
    targetLongEdge: number;
    algorithm: ImageUpscaleAlgorithm;
};

export type ImageSplitParams = {
    horizontalLines: number[];
    verticalLines: number[];
};

export type ImageSplitPiece = {
    row: number;
    column: number;
    dataUrl: string;
};

export async function cropDataUrl(dataUrl: string, crop?: ImageCropRect) {
    const image = await loadImage(dataUrl);
    if (crop) {
        return drawCrop(image, Math.floor(crop.x * image.width), Math.floor(crop.y * image.height), Math.ceil(crop.width * image.width), Math.ceil(crop.height * image.height));
    }
    const size = Math.min(image.width, image.height);
    const sx = Math.max(0, Math.floor((image.width - size) / 2));
    const sy = Math.max(0, Math.floor((image.height - size) / 2));
    return drawCrop(image, sx, sy, size, size);
}

export async function splitDataUrl(dataUrl: string, params: ImageSplitParams): Promise<ImageSplitPiece[]> {
    const image = await loadImage(dataUrl);
    const xCuts = buildSplitCuts(params.verticalLines, image.width);
    const yCuts = buildSplitCuts(params.horizontalLines, image.height);
    const pieces: ImageSplitPiece[] = [];

    for (let row = 0; row < yCuts.length - 1; row += 1) {
        const sy = yCuts[row];
        const sh = yCuts[row + 1] - sy;
        for (let column = 0; column < xCuts.length - 1; column += 1) {
            const sx = xCuts[column];
            const sw = xCuts[column + 1] - sx;
            pieces.push({ row, column, dataUrl: drawCrop(image, sx, sy, sw, sh) });
        }
    }

    return pieces;
}

function buildSplitCuts(lines: number[], size: number) {
    return [0, ...lines.map((line) => Math.round(line * size)).filter((line) => line > 0 && line < size).sort((a, b) => a - b), size];
}

export async function transformAngleDataUrl(dataUrl: string, params: ImageAngleTransform) {
    const image = await loadImage(dataUrl);
    const canvas = document.createElement("canvas");
    const padding = Math.round(Math.max(image.width, image.height) * 0.18);
    canvas.width = image.width + padding * 2;
    canvas.height = image.height + padding * 2;
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    context.clearRect(0, 0, canvas.width, canvas.height);

    const horizontal = params.horizontalAngle / 60;
    const pitch = params.pitchAngle / 45;
    const distanceScale = 1.12 - params.cameraDistance * 0.035;
    const wideScale = params.wideAngle ? 0.88 : 1;
    const scale = Math.max(0.64, Math.min(1.1, distanceScale * wideScale));
    const width = image.width * scale * (1 - Math.abs(horizontal) * 0.28);
    const height = image.height * scale * (1 - Math.abs(pitch) * 0.18);
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const skewX = horizontal * image.width * 0.18;
    const skewY = pitch * image.height * 0.12;
    const x = cx - width / 2 + horizontal * padding * 0.5;
    const y = cy - height / 2 + pitch * padding * 0.45;

    context.save();
    context.setTransform(1, pitch * 0.08, horizontal * -0.1, 1, 0, 0);
    context.drawImage(image, x + skewX, y + skewY, width, height);
    context.restore();

    if (params.wideAngle) {
        const gradient = context.createRadialGradient(cx, cy, Math.min(canvas.width, canvas.height) * 0.2, cx, cy, Math.max(canvas.width, canvas.height) * 0.62);
        gradient.addColorStop(0, "rgba(255,255,255,0)");
        gradient.addColorStop(1, "rgba(0,0,0,0.18)");
        context.fillStyle = gradient;
        context.fillRect(0, 0, canvas.width, canvas.height);
    }

    return canvas.toDataURL("image/png");
}

export async function storeMaskReference(source: string, mask: HTMLCanvasElement, isCurrent: () => boolean): Promise<ReferenceImage | null> {
    const token = useUserStore.getState().token;
    if (mask.width * mask.height > 24_000_000) throw new Error("局部编辑原图超过 2400 万像素，请先缩小图片");
    const maskUrl = mask.toDataURL("image/png");
    const response = await fetch(getProxyUrl(source));
    if (!response.ok) throw new Error("读取原图失败：" + response.status);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const image = await loadImage(url).finally(() => URL.revokeObjectURL(url));
    if (image.naturalWidth !== mask.width || image.naturalHeight !== mask.height) throw new Error("选区与原图尺寸不一致，请重新打开图片");
    // PNG 原样交给合成器。经 Canvas 重绘会改变选区外半透明像素的 RGB 值。
    let originalPng: Blob | string = blob;
    if (blob.type !== "image/png") {
        const canvas = document.createElement("canvas");
        canvas.width = mask.width;
        canvas.height = mask.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("无法读取原图");
        context.drawImage(image, 0, 0);
        originalPng = canvas.toDataURL("image/png");
    }
    if (!isCurrent() || token !== useUserStore.getState().token) return null;
    const uploads = await Promise.allSettled([uploadImage(originalPng, { token, requireServer: true }), uploadImage(maskUrl, { token, requireServer: true })]);
    const [imageUpload, maskUpload] = uploads;
    if (imageUpload.status === "rejected" || maskUpload.status === "rejected" || !isCurrent() || token !== useUserStore.getState().token) {
        const keys = uploads.flatMap(result => result.status === "fulfilled" ? [result.value.storageKey] : []);
        await deleteStoredImages(keys, token);
        if (imageUpload.status === "rejected") throw imageUpload.reason;
        if (maskUpload.status === "rejected") throw maskUpload.reason;
        return null;
    }
    const original = imageUpload.value;
    const selection = maskUpload.value;
    return { id: selection.storageKey, name: "mask-edit.png", type: "image/png", dataUrl: original.url, storageKey: original.storageKey, maskStorageKey: selection.storageKey };
}

export async function buildRegionReference(dataUrl: string, regions: ImageCropRect[], isCurrent: () => boolean) {
    if (!isCurrent()) return null;
    const image = await loadImage(dataUrl);
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建选区");
    for (const region of regions) {
        const left = Math.round(region.x * canvas.width);
        const top = Math.round(region.y * canvas.height);
        const right = Math.round((region.x + region.width) * canvas.width);
        const bottom = Math.round((region.y + region.height) * canvas.height);
        if (right <= left || bottom <= top) throw new Error("选区在原图上不足一个像素，请重新定位");
        context.fillRect(left, top, right - left, bottom - top);
    }
    return storeMaskReference(dataUrl, canvas, isCurrent);
}

export async function upscaleDataUrl(dataUrl: string, params: ImageUpscaleParams) {
    const image = await loadImage(dataUrl);
    const { width, height } = resolveUpscaleSize(image.width, image.height, params.targetLongEdge);
    return params.algorithm === "high" ? drawStepUpscale(image, width, height) : drawResize(image, image.width, image.height, width, height, params.algorithm);
}

export function resolveUpscaleSize(width: number, height: number, targetLongEdge: number) {
    const longEdge = Math.max(1, width, height);
    const target = Math.min(MAX_UPSCALE_LONG_EDGE, Math.max(1, Math.round(targetLongEdge)));
    const scale = target / longEdge;
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function drawCrop(image: HTMLImageElement, sx: number, sy: number, sw: number, sh: number) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, sw);
    canvas.height = Math.max(1, sh);
    const context = canvas.getContext("2d");
    if (!context) return image.src;
    context.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
}

function drawStepUpscale(image: HTMLImageElement, width: number, height: number) {
    let source: CanvasImageSource = image;
    let sourceWidth = image.width;
    let sourceHeight = image.height;

    while (sourceWidth * 2 < width && sourceHeight * 2 < height) {
        const nextWidth = sourceWidth * 2;
        const nextHeight = sourceHeight * 2;
        const next = drawResizeCanvas(source, sourceWidth, sourceHeight, nextWidth, nextHeight, "high");
        source = next;
        sourceWidth = nextWidth;
        sourceHeight = nextHeight;
    }

    return drawResize(source, sourceWidth, sourceHeight, width, height, "high");
}

function drawResize(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, width: number, height: number, algorithm: ImageUpscaleAlgorithm) {
    return drawResizeCanvas(source, sourceWidth, sourceHeight, width, height, algorithm).toDataURL("image/png");
}

function drawResizeCanvas(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, width: number, height: number, algorithm: ImageUpscaleAlgorithm) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return canvas;
    context.imageSmoothingEnabled = algorithm !== "nearest";
    context.imageSmoothingQuality = algorithm === "bilinear" ? "medium" : "high";
    context.drawImage(source, 0, 0, sourceWidth, sourceHeight, 0, 0, width, height);
    return canvas;
}

/** 把图片自下而上叠成一张 PNG。跨域图先取成 data URL 再画，否则画布被污染后导不出来。 */
export async function composeDataUrls(images: { dataUrl: string; storageKey?: string; offsetX?: number; offsetY?: number }[]) {
    if (!images.length) throw new Error("没有可合成的图层");
    const loaded = await Promise.all(images.map(async (image) => loadImage(await imageToDataUrl(image))));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(...loaded.map((image) => image.naturalWidth));
    canvas.height = Math.max(...loaded.map((image) => image.naturalHeight));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器不支持图片合成");
    loaded.forEach((image, i) => context.drawImage(image, canvas.width * (images[i].offsetX || 0) / 100, canvas.height * (images[i].offsetY || 0) / 100));
    return canvas.toDataURL("image/png");
}

function surface(width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法创建图像");
    return context;
}

export type CanvasExportFormat = "png" | "jpeg" | "webp" | "psd";

export type ImageLayout = { width?: number; height?: number; background: string; scale: number; shadowOpacity: number };

const maxLayerPixels = 64_000_000;

function layoutBackground(width: number, height: number, background: string) {
    const merged = surface(width, height);
    merged.fillStyle = background;
    merged.fillRect(0, 0, width, height);
    const layers = [{ title: "底色", dataUrl: merged.canvas.toDataURL() }];
    return { merged, layers };
}

const collageSide = 2000;
export const maxCollageImages = Math.floor(maxLayerPixels / (collageSide * collageSide)) - 1;

export function collageImageRect(total: number, index: number, imageWidth: number, imageHeight: number) {
    const columns = Math.ceil(Math.sqrt(total));
    const rows = Math.ceil(total / columns);
    const row = Math.floor(index / columns);
    const count = Math.min(columns, total - row * columns);
    const column = index % columns + (columns - count) / 2;
    // 相邻格子共用同一条取整后的边界，三列时避免重叠一像素。
    const left = Math.round(column * collageSide / columns);
    const top = Math.round(row * collageSide / rows);
    const cellWidth = Math.round((column + 1) * collageSide / columns) - left;
    const cellHeight = Math.round((row + 1) * collageSide / rows) - top;
    const ratio = Math.min(cellWidth / imageWidth, cellHeight / imageHeight);
    const width = Math.max(1, Math.round(imageWidth * ratio));
    const height = Math.max(1, Math.round(imageHeight * ratio));
    return { x: left + Math.floor((cellWidth - width) / 2), y: top + Math.floor((cellHeight - height) / 2), width, height };
}

export async function layoutCollage(nodes: CanvasNodeData[]) {
    const side = collageSide;
    if (nodes.length > maxCollageImages) throw new Error(`为支持 PSD 导出，一次最多拼接 ${maxCollageImages} 张图片`);
    const { merged, layers } = layoutBackground(side, side, "#ffffff");
    const foreground = surface(side, side);
    foreground.imageSmoothingQuality = "high";
    for (const [index, node] of nodes.entries()) {
        const source = await visibleCanvasImage(node);
        if (!source) throw new Error(`无法读取图片：${node.title}`);
        const image = await loadImage(source);
        const { x, y, width, height } = collageImageRect(nodes.length, index, image.naturalWidth, image.naturalHeight);
        foreground.clearRect(0, 0, side, side);
        foreground.drawImage(image, x, y, width, height);
        layers.push({ title: node.title, dataUrl: foreground.canvas.toDataURL() });
        merged.drawImage(foreground.canvas, 0, 0);
    }
    return { width: side, height: side, dataUrl: merged.canvas.toDataURL(), layers, prompt: `多图拼接：${nodes.length} 张，${side}×${side}，白底等比居中` };
}

export async function layoutImage(dataUrl: string, options: ImageLayout) {
    const image = await loadImage(dataUrl);
    const { width = image.naturalWidth, height = image.naturalHeight, background, scale, shadowOpacity } = options;
    if (Math.max(width, height) > 4096) throw new Error("排版尺寸过大，请指定不超过 4096 的宽度和高度");
    const ratio = Math.min(width / image.naturalWidth, height / image.naturalHeight) * scale;
    const placedWidth = Math.max(1, Math.round(image.naturalWidth * ratio));
    const placedHeight = Math.max(1, Math.round(image.naturalHeight * ratio));
    const left = Math.floor((width - placedWidth) / 2);
    const top = Math.floor((height - placedHeight) / 2);
    const { merged, layers } = layoutBackground(width, height, background);
    const foreground = surface(width, height);
    if (shadowOpacity > 0) {
        foreground.save();
        foreground.translate(width / 2, top + placedHeight);
        foreground.scale(placedWidth * 0.48, placedHeight * 0.06);
        const gradient = foreground.createRadialGradient(0, 0, 0, 0, 0, 1);
        gradient.addColorStop(0, `rgba(0,0,0,${shadowOpacity})`);
        gradient.addColorStop(1, "rgba(0,0,0,0)");
        foreground.fillStyle = gradient;
        foreground.fillRect(-1, -1, 2, 2);
        foreground.restore();
        layers.push({ title: "底部柔影", dataUrl: foreground.canvas.toDataURL() });
        merged.drawImage(foreground.canvas, 0, 0);
        foreground.clearRect(0, 0, width, height);
    }
    foreground.imageSmoothingQuality = "high";
    foreground.drawImage(image, left, top, placedWidth, placedHeight);
    layers.push({ title: "原图", dataUrl: foreground.canvas.toDataURL() });
    merged.drawImage(foreground.canvas, 0, 0);
    const percent = (value: number) => `${Number((value * 100).toFixed(4))}%`;
    return { width, height, dataUrl: merged.canvas.toDataURL(), layers, prompt: `本地分层排版 layout_image：${width}×${height}，底色 ${background}，等比居中 ${percent(scale)}（${placedWidth}×${placedHeight}），底部柔影 ${percent(shadowOpacity)}` };
}

async function renderCanvasImage(node: CanvasNodeData, format: CanvasExportFormat) {
    const meta = node.metadata;
    const layers = meta?.layers?.length ? meta.layers : [{ title: node.title, content: meta?.content, storageKey: meta?.storageKey, visible: true }];
    const children = [];
    let width = 0;
    let height = 0;
    let pixels = 0;
    for (const layer of layers) {
        if (!layer.visible && format !== "psd") continue;
        const url = layer.content?.startsWith("blob:") ? layer.content : await imageToDataUrl({ dataUrl: layer.content, storageKey: layer.storageKey });
        if (!url) throw new Error(`无法读取图层：${layer.title}`);
        const image = await loadImage(url);
        width = Math.max(width, image.naturalWidth);
        height = Math.max(height, image.naturalHeight);
        pixels += image.naturalWidth * image.naturalHeight;
        if (pixels > maxLayerPixels || width * height > 32000000 || Math.max(width, height) > 16384) throw new Error("图片或图层总尺寸过大，请缩小后导出");
        const context = surface(image.naturalWidth, image.naturalHeight);
        context.drawImage(image, 0, 0);
        children.push({ name: layer.title, hidden: !layer.visible, canvas: context.canvas });
    }
    if (!children.length) throw new Error("没有可见的图层");
    const merged = surface(width, height);
    if (format === "jpeg") {
        merged.fillStyle = "#ffffff";
        merged.fillRect(0, 0, width, height);
    }
    for (const layer of children) if (!layer.hidden) merged.drawImage(layer.canvas, 0, 0);
    return { width, height, canvas: merged.canvas, children };
}

export async function visibleCanvasImage(node: CanvasNodeData) {
    if (!node.metadata?.layers?.length) return imageToDataUrl({ dataUrl: node.metadata?.content, storageKey: node.metadata?.storageKey });
    const { canvas } = await renderCanvasImage(node, "png");
    const url = canvas.toDataURL();
    if (!url.startsWith("data:image/png")) throw new Error("无法合成可见图层");
    return url;
}

export async function canvasImageFile(node: CanvasNodeData, format: CanvasExportFormat) {
    const image = await renderCanvasImage(node, format);
    if (format === "psd") {
        const { writePsd } = await import("ag-psd");
        return new Blob([writePsd(image, { noBackground: true })], { type: "image/vnd.adobe.photoshop" });
    }
    const mime = `image/${format}`;
    return new Promise<Blob>((resolve, reject) => image.canvas.toBlob((blob) => {
        if (blob?.type === mime) resolve(blob);
        else reject(new Error(`浏览器无法导出 ${format.toUpperCase()}`));
    }, mime, 0.95));
}

function loadImage(dataUrl: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        let src = dataUrl;
        if (dataUrl.startsWith("http")) {
            src = getProxyUrl(dataUrl);
            image.crossOrigin = "anonymous";
        }
        image.onload = () => resolve(image);
        image.onerror = (err) => reject(err);
        image.src = src;
    });
}

// 读取 PSD 文件，合成其可见图层为一张 PNG dataUrl（供像素编辑/贴图使用）。
export async function psdFileToDataUrl(file: File): Promise<string> {
    const { readPsd } = await import("ag-psd");
    // 浏览器环境 ag-psd 自动使用全局 canvas，无需 Node 版 initialize-canvas。
    const buffer = await file.arrayBuffer();
    const psd = readPsd(buffer);
    const canvas = document.createElement("canvas");
    canvas.width = psd.width;
    canvas.height = psd.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建画布");
    const drawChildren = (children: typeof psd.children) => {
        for (const child of children || []) {
            if ("children" in child && child.children) { drawChildren(child.children); continue; }
            if (child.hidden) continue;
            const layerCanvas = (child as { canvas?: HTMLCanvasElement }).canvas;
            if (layerCanvas) {
                context.globalAlpha = "opacity" in child && typeof child.opacity === "number" ? child.opacity / 100 : 1;
                context.drawImage(layerCanvas, child.left || 0, child.top || 0);
            }
        }
    };
    drawChildren(psd.children);
    context.globalAlpha = 1;
    return canvas.toDataURL("image/png");
}
