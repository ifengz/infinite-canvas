import { getProxyUrl } from "@/services/image-storage";

// 图片源：dataUrl 直接用；远程 URL 走代理，避免跨域/鉴权导致加载失败。
const resolveSrc = (src: string) => (src.startsWith("data:") || src.startsWith("blob:")) ? src : getProxyUrl(src);

/** 像素编辑器图层：位置/尺寸/旋转都相对编辑画布左上角，画布原图尺寸即基准。 */
export type PixelEditLayer = {
    id: string;
    title: string;
    dataUrl: string;
    // 实时绘制源：擦除后先挂 canvas 立即显示，dataUrl 由 toBlob 异步补齐，避免同步 toDataURL 阻塞。
    canvas?: HTMLCanvasElement;
    visible: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    opacity: number;
    flipH?: boolean;
    flipV?: boolean;
};

export type PixelColorAdjust = {
    brightness: number;
    contrast: number;
    saturate: number;
    temperature: number;
};

export const defaultColorAdjust: PixelColorAdjust = { brightness: 100, contrast: 100, saturate: 100, temperature: 0 };

export type PixelCanvasTransform = {
    rotation: 0 | 90 | 180 | 270;
    flipH: boolean;
    flipV: boolean;
};

export const defaultCanvasTransform: PixelCanvasTransform = { rotation: 0, flipH: false, flipV: false };

export type PixelCompositeResult = { dataUrl: string; width: number; height: number };

function filterString(adjust: PixelColorAdjust) {
    // 默认调整时不设置任何 filter：canvas filter 即使等值也会强制走软件滤镜管线，
    // 对大图逐像素处理，是预览卡顿的主因之一。
    const isDefault = adjust.brightness === 100 && adjust.contrast === 100 && adjust.saturate === 100 && !adjust.temperature;
    if (isDefault) return "none";
    const sepia = adjust.temperature > 0 ? Math.min(1, adjust.temperature / 100) * 0.45 : 0;
    const hue = adjust.temperature < 0 ? (adjust.temperature / 100) * 30 : 0;
    return `brightness(${adjust.brightness}%) contrast(${adjust.contrast}%) saturate(${adjust.saturate}%) sepia(${sepia}) hue-rotate(${hue}deg)`;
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

export function transformedSize(width: number, height: number, transform: PixelCanvasTransform) {
    return transform.rotation === 90 || transform.rotation === 270 ? { width: height, height: width } : { width, height };
}

// dataUrl 解码缓存：预览每帧都要重画所有图层，若每次 new Image() 从 dataUrl 重新解码
// 整张 4K 图，指针每动一下就是几十~几百毫秒，根本无法跟手。按 dataUrl 缓存已解码的
// image 对象，同一图层内容未变时直接复用，只有 dataUrl 变化（擦除/换图）才解码一次。
const decodedImageCache = new Map<string, HTMLImageElement>();

function loadImage(src: string): Promise<HTMLImageElement> {
    const cached = decodedImageCache.get(src);
    if (cached?.complete && cached.naturalWidth > 0) return Promise.resolve(cached);
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
            decodedImageCache.set(src, image);
            resolve(image);
        };
        image.onerror = () => reject(new Error("读取图片失败"));
        image.src = resolveSrc(src);
    });
}

// 同步取已解码图片；未缓存则发起加载并在解码后回调通知重绘，本次先跳过该图层。
// 用于高频预览：命中缓存时零 Promise、零 await，每帧纯同步绘制。
function cachedImage(src: string, onDecoded?: () => void): HTMLImageElement | null {
    const cached = decodedImageCache.get(src);
    if (cached) {
        if (cached.complete && cached.naturalWidth > 0) return cached;
        return null;
    }
    const image = new Image();
    decodedImageCache.set(src, image);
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
): boolean {
    let pending = false;
    const out = transformedSize(width, height, transform);
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.save();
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
            image = cachedImage(layer.dataUrl, onDecoded);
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

/** 预览画布坐标（变换后）逆推回原图坐标，供命中检测和擦除定位。 */
export function toSourcePoint(point: { x: number; y: number }, width: number, height: number, transform: PixelCanvasTransform) {
    const out = transformedSize(width, height, transform);
    let x = point.x - out.width / 2;
    let y = point.y - out.height / 2;
    if (transform.flipH) x = -x;
    if (transform.flipV) y = -y;
    const angle = (-transform.rotation * Math.PI) / 180;
    return { x: x * Math.cos(angle) - y * Math.sin(angle) + width / 2, y: x * Math.sin(angle) + y * Math.cos(angle) + height / 2 };
}

/** 把所有可见图层合成一张图；整图旋转 90/270 时交换宽高。 */
export async function compositePixelLayers(layers: PixelEditLayer[], width: number, height: number, adjust: PixelColorAdjust = defaultColorAdjust, transform: PixelCanvasTransform = defaultCanvasTransform): Promise<PixelCompositeResult> {
    const size = transformedSize(width, height, transform);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) return { dataUrl: "", width: size.width, height: size.height };
    await paintComposite(context, layers, width, height, adjust, transform);
    return { dataUrl: canvas.toDataURL("image/png"), width: size.width, height: size.height };
}

/** 每一层单独渲染成整张画布尺寸的透明图，供节点图层面板叠放显示与单独提取。 */
export async function buildPixelLayerSnapshots(layers: PixelEditLayer[], width: number, height: number, adjust: PixelColorAdjust = defaultColorAdjust, transform: PixelCanvasTransform = defaultCanvasTransform) {
    const size = transformedSize(width, height, transform);
    const result: { id: string; title: string; content: string; width: number; height: number }[] = [];
    for (const layer of layers) {
        const canvas = document.createElement("canvas");
        canvas.width = size.width;
        canvas.height = size.height;
        const context = canvas.getContext("2d");
        if (!context) continue;
        await paintComposite(context, layers, width, height, adjust, transform, layer.id);
        result.push({ id: layer.id, title: layer.title, content: canvas.toDataURL("image/png"), width: size.width, height: size.height });
    }
    return result;
}

/** 生成透明文字图层，尺寸与编辑画布一致。 */
export async function createTextLayerDataUrl(text: string, options: { fontSize: number; color: string; x: number; y: number; bold?: boolean }, width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return "";
    context.font = `${options.bold ? "700 " : ""}${options.fontSize}px sans-serif`;
    context.fillStyle = options.color;
    context.textBaseline = "top";
    context.fillText(text, options.x, options.y);
    return canvas.toDataURL("image/png");
}

// ===== 选中框与角点拖拽：预览坐标 <-> 原图坐标的换算 =====

const CORNERS = [
    { key: "nw", sx: -1, sy: -1 }, { key: "ne", sx: 1, sy: -1 },
    { key: "se", sx: 1, sy: 1 }, { key: "sw", sx: -1, sy: 1 },
] as const;
export type PixelCorner = (typeof CORNERS)[number]["key"];

function rotateXY(x: number, y: number, angle: number) {
    const c = Math.cos(angle), s = Math.sin(angle);
    return { x: x * c - y * s, y: x * s + y * c };
}

// 图层局部角点 -> 原图坐标（含该图层自身的旋转/翻转）
function layerCornerSource(layer: PixelEditLayer, corner: (typeof CORNERS)[number]) {
    const cx = layer.x + layer.width / 2;
    const cy = layer.y + layer.height / 2;
    let lx = corner.sx * layer.width / 2;
    let ly = corner.sy * layer.height / 2;
    if (layer.flipH) lx = -lx;
    if (layer.flipV) ly = -ly;
    const r = rotateXY(lx, ly, (layer.rotation * Math.PI) / 180);
    return { x: cx + r.x, y: cy + r.y };
}

// 原图坐标 -> 预览 canvas 像素坐标（与 paintCompositeSync 的变换链一致）
export function sourceToPreview(point: { x: number; y: number }, width: number, height: number, transform: PixelCanvasTransform, previewScale: number, outW: number, outH: number) {
    let p = rotateXY(point.x - width / 2, point.y - height / 2, (transform.rotation * Math.PI) / 180);
    if (transform.flipH) p = { x: -p.x, y: p.y };
    if (transform.flipV) p = { x: p.x, y: -p.y };
    return { x: (p.x + outW / 2) * previewScale, y: (p.y + outH / 2) * previewScale };
}

// 预览 canvas 像素坐标 -> 原图坐标（sourceToPreview 的逆）
export function previewToSource(point: { x: number; y: number }, width: number, height: number, transform: PixelCanvasTransform, previewScale: number, outW: number, outH: number) {
    let p = { x: point.x / previewScale - outW / 2, y: point.y / previewScale - outH / 2 };
    if (transform.flipV) p = { x: p.x, y: -p.y };
    if (transform.flipH) p = { x: -p.x, y: p.y };
    p = rotateXY(p.x, p.y, (-transform.rotation * Math.PI) / 180);
    return { x: p.x + width / 2, y: p.y + height / 2 };
}

// 选中图层四角在预览 canvas 上的像素坐标，供绘制与命中检测
export function layerHandlePoints(layer: PixelEditLayer, transform: PixelCanvasTransform, previewScale: number, width: number, height: number) {
    const out = transformedSize(width, height, transform);
    return CORNERS.map((corner) => {
        const src = layerCornerSource(layer, corner);
        return { key: corner.key, ...sourceToPreview(src, width, height, transform, previewScale, out.width, out.height) };
    });
}

// 拖动某角到原图坐标 point，保持对角固定，返回新的位置与尺寸（图层自身旋转时按局部坐标反算）
// keepRatio=true（按住 Shift）时按图层当前宽高比等比缩放。
export function resizeLayerFromCorner(layer: PixelEditLayer, cornerKey: PixelCorner, point: { x: number; y: number }, keepRatio = false) {
    const cx = layer.x + layer.width / 2;
    const cy = layer.y + layer.height / 2;
    const angle = (layer.rotation * Math.PI) / 180;
    // 鼠标点转到图层局部（先逆整体旋转，再逆图层自身旋转）
    const dx = point.x - cx, dy = point.y - cy;
    const local = rotateXY(dx, dy, -angle);
    const lx = layer.flipH ? -local.x : local.x;
    const ly = layer.flipV ? -local.y : local.y;
    const corner = CORNERS.find((item) => item.key === cornerKey)!;
    // 对角锚点（局部坐标）
    const ax = -corner.sx * layer.width / 2;
    const ay = -corner.sy * layer.height / 2;
    let newW = Math.max(16, Math.abs(lx - ax));
    let newH = Math.max(16, Math.abs(ly - ay));
    if (keepRatio && layer.width > 0 && layer.height > 0) {
        const ratio = layer.width / layer.height;
        if (newW / newH > ratio) newH = newW / ratio; else newW = newH * ratio;
    }
    const midLocalX = (lx + ax) / 2;
    const midLocalY = (ly + ay) / 2;
    let mx = layer.flipH ? -midLocalX : midLocalX;
    let my = layer.flipV ? -midLocalY : midLocalY;
    const rotated = rotateXY(mx, my, angle);
    return {
        x: cx + rotated.x - newW / 2,
        y: cy + rotated.y - newH / 2,
        width: newW,
        height: newH,
    };
}
