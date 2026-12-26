import { getProxyUrl } from "@/services/image-storage";
import { defaultCanvasTransform, defaultColorAdjust, filterString, findContentBounds, transformedSize, type ContentBounds, type PixelCanvasTransform, type PixelColorAdjust, type PixelEditLayer } from "./canvas-pixel-geometry";

// 纯几何函数与类型在 canvas-pixel-geometry.ts，可脱离浏览器单测；此处 re-export 保持调用方 import 路径不变。
export * from "./canvas-pixel-geometry";

// 图片源：dataUrl 直接用；远程 URL 走代理，避免跨域/鉴权导致加载失败。
const resolveSrc = (src: string) => (src.startsWith("data:") || src.startsWith("blob:")) ? src : getProxyUrl(src);

export type PixelCompositeResult = { dataUrl: string; width: number; height: number; bounds?: ContentBounds };

// 按内容边界裁剪 canvas（四周透明留白去掉），返回新 canvas 与边界。
function trimCanvas(source: HTMLCanvasElement, bounds: ContentBounds) {
    const canvas = document.createElement("canvas");
    canvas.width = bounds.width;
    canvas.height = bounds.height;
    canvas.getContext("2d")?.drawImage(source, -bounds.x, -bounds.y);
    return canvas;
}

// 异步把 canvas 编码为 PNG dataUrl：toBlob 在后台线程编码，主线程不阻塞
// （同步 toDataURL 对 4K 图要 ~500ms，是擦除松手卡顿的主因）。
export function canvasToDataUrlAsync(canvas: HTMLCanvasElement): Promise<string> {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (!blob) { reject(new Error("图片编码失败")); return; }
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(new Error("图片读取失败"));
            reader.readAsDataURL(blob);
        }, "image/png");
    });
}

// dataUrl 解码缓存：预览每帧都要重画所有图层，若每次 new Image() 从 dataUrl 重新解码
// 整张 4K 图，指针每动一下就是几十~几百毫秒，根本无法跟手。按 dataUrl 缓存已解码的
// image 对象，同一图层内容未变时直接复用，只有 dataUrl 变化（擦除/换图）才解码一次。
// 上限防止反复擦除/换图产生的新 dataUrl 无限累积解码图（每张 4K 约 30MB）。
const DECODED_CACHE_MAX = 24;
const decodedImageCache = new Map<string, HTMLImageElement>();
function cacheDecoded(src: string, image: HTMLImageElement) {
    decodedImageCache.set(src, image);
    if (decodedImageCache.size > DECODED_CACHE_MAX) {
        const oldest = decodedImageCache.keys().next().value;
        if (oldest) decodedImageCache.delete(oldest);
    }
}

function loadImage(src: string): Promise<HTMLImageElement> {
    const cached = decodedImageCache.get(src);
    if (cached?.complete && cached.naturalWidth > 0) return Promise.resolve(cached);
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
            cacheDecoded(src, image);
            resolve(image);
        };
        image.onerror = () => reject(new Error("读取图片失败"));
        image.src = resolveSrc(src);
    });
}

// 同步取已解码图片；未缓存则发起加载并在解码后回调通知重绘，本次先跳过该图层。
// 用于高频预览：命中缓存时零 Promise、零 await，每帧纯同步绘制。
export function previewImage(src: string, onDecoded?: () => void): HTMLImageElement | null {
    const cached = decodedImageCache.get(src);
    if (cached) {
        if (cached.complete && cached.naturalWidth > 0) return cached;
        // 预热时可能还没有绘制回调，首绘需在解码完成后补画。
        if (onDecoded) cached.onload = onDecoded;
        return null;
    }
    const image = new Image();
    cacheDecoded(src, image);
    image.onload = () => onDecoded?.();
    // 加载失败清掉缓存，允许下次操作时重试（不立即 onDecoded，避免失败-重绘死循环）。
    image.onerror = () => { decodedImageCache.delete(src); };
    image.src = resolveSrc(src);
    return null;
}

// 同步合成预览：图片全部命中缓存时零异步、零 await，适合每帧调用。
// 返回是否有图层尚未解码完成（完成时由 onDecoded 触发重绘）。
export function paintCompositeSync(
    context: CanvasRenderingContext2D, layers: PixelEditLayer[], width: number, height: number,
    adjust: PixelColorAdjust, transform: PixelCanvasTransform, previewScale: number,
    override?: { layerId: string; source: CanvasImageSource }, onDecoded?: () => void,
    pan: { x: number; y: number } = { x: 0, y: 0 },
): boolean {
    let pending = false;
    const out = transformedSize(width, height, transform);
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.save();
    context.translate(pan.x, pan.y);
    context.scale(previewScale, previewScale);
    context.translate(out.width / 2, out.height / 2);
    if (transform.flipH) context.scale(-1, 1);
    if (transform.flipV) context.scale(1, -1);
    context.rotate((transform.rotation * Math.PI) / 180);
    context.translate(-width / 2, -height / 2);
    const filter = filterString(adjust);
    context.filter = filter;
    for (const layer of layers) {
        if (!layer.visible) continue;
        let image: CanvasImageSource | null;
        if (override && override.layerId === layer.id) {
            image = override.source;
        } else if (layer.canvas) {
            image = layer.canvas;
        } else {
            image = previewImage(layer.dataUrl, onDecoded);
            if (!image) { pending = true; continue; }
        }
        context.save();
        context.globalAlpha = layer.opacity;
        context.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
        context.rotate((layer.rotation * Math.PI) / 180);
        if (layer.flipH) context.scale(-1, 1);
        if (layer.flipV) context.scale(1, -1);
        context.drawImage(image, -layer.width / 2, -layer.height / 2, layer.width, layer.height);
        context.restore();
    }
    context.restore();
    return pending;
}

export async function paintComposite(context: CanvasRenderingContext2D, layers: PixelEditLayer[], width: number, height: number, adjust: PixelColorAdjust = defaultColorAdjust, transform: PixelCanvasTransform = defaultCanvasTransform, onlyLayerId?: string, options?: { scale?: number; override?: { layerId: string; source: CanvasImageSource } }) {
    const scale = options?.scale ?? 1;
    const out = transformedSize(width, height, transform);
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.save();
    context.scale(scale, scale);
    context.translate(out.width / 2, out.height / 2);
    if (transform.flipH) context.scale(-1, 1);
    if (transform.flipV) context.scale(1, -1);
    context.rotate((transform.rotation * Math.PI) / 180);
    context.translate(-width / 2, -height / 2);
    context.filter = filterString(adjust);
    for (const layer of layers) {
        if (!layer.visible || (onlyLayerId && layer.id !== onlyLayerId)) continue;
        const image: CanvasImageSource = options?.override?.layerId === layer.id ? options.override.source : layer.canvas ? layer.canvas : await loadImage(layer.dataUrl);
        context.save();
        context.globalAlpha = layer.opacity;
        context.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
        context.rotate((layer.rotation * Math.PI) / 180);
        if (layer.flipH) context.scale(-1, 1);
        if (layer.flipV) context.scale(1, -1);
        context.drawImage(image, -layer.width / 2, -layer.height / 2, layer.width, layer.height);
        context.restore();
    }
    context.restore();
}

/** 把所有可见图层合成一张图；整图旋转 90/270 时交换宽高。trim=true 时裁掉四周透明留白。 */
export async function compositePixelLayers(layers: PixelEditLayer[], width: number, height: number, adjust: PixelColorAdjust = defaultColorAdjust, transform: PixelCanvasTransform = defaultCanvasTransform, trim = false): Promise<PixelCompositeResult> {
    const size = transformedSize(width, height, transform);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) return { dataUrl: "", width: size.width, height: size.height };
    await paintComposite(context, layers, width, height, adjust, transform);
    if (trim) {
        try {
            const bounds = findContentBounds(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
            if (bounds && (bounds.width < canvas.width || bounds.height < canvas.height || bounds.x || bounds.y)) {
                const trimmed = trimCanvas(canvas, bounds);
                return { dataUrl: trimmed.toDataURL("image/png"), width: bounds.width, height: bounds.height, bounds };
            }
        } catch {
            // getImageData 失败（如极端跨域）时跳过裁剪，保证保存不中断。
        }
    }
    return { dataUrl: canvas.toDataURL("image/png"), width: size.width, height: size.height };
}

/** 每一层单独渲染成整张画布尺寸的透明图，供节点图层面板叠放显示与单独提取。bounds 用于与合成图一致地裁剪。 */
export async function buildPixelLayerSnapshots(layers: PixelEditLayer[], width: number, height: number, adjust: PixelColorAdjust = defaultColorAdjust, transform: PixelCanvasTransform = defaultCanvasTransform, bounds?: ContentBounds) {
    const size = bounds ? { width: bounds.width, height: bounds.height } : transformedSize(width, height, transform);
    const result: { id: string; title: string; content: string; width: number; height: number }[] = [];
    for (const layer of layers) {
        const canvas = document.createElement("canvas");
        canvas.width = bounds ? transformedSize(width, height, transform).width : size.width;
        canvas.height = bounds ? transformedSize(width, height, transform).height : size.height;
        const context = canvas.getContext("2d");
        if (!context) continue;
        await paintComposite(context, layers, width, height, adjust, transform, layer.id);
        const final = bounds ? trimCanvas(canvas, bounds) : canvas;
        result.push({ id: layer.id, title: layer.title, content: final.toDataURL("image/png"), width: size.width, height: size.height });
    }
    return result;
}

/** 生成透明文字图层，尺寸与编辑画布一致。文字以 x 为中心，比画布还宽时逐级缩小字号（最小 8px），避免两侧被裁掉。 */
export async function createTextLayerDataUrl(text: string, options: { fontSize: number; color: string; x: number; y: number; bold?: boolean }, width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return "";
    const font = (size: number) => `${options.bold ? "700 " : ""}${size}px sans-serif`;
    let fontSize = options.fontSize;
    context.textAlign = "center";
    context.textBaseline = "top";
    for (context.font = font(fontSize); fontSize > 8 && context.measureText(text).width > width * 0.9; fontSize = Math.max(8, Math.floor(fontSize * 0.9)), context.font = font(fontSize));
    context.fillStyle = options.color;
    context.fillText(text, options.x, options.y);
    return canvas.toDataURL("image/png");
}
