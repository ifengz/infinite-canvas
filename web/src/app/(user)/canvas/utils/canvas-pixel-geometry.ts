// 像素编辑的纯几何计算：坐标变换、角点缩放、选区映射。
// 不依赖浏览器 API 或项目服务，便于直接单测；canvas-pixel-edit.ts 从此处 re-export。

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

/** 像素编辑器图层：位置/尺寸/旋转都相对编辑画布左上角，画布原图尺寸即基准。 */
export type PixelEditLayer = {
    id: string;
    title: string;
    dataUrl: string;
    // 实时绘制源：擦除后先挂 canvas 立即显示，dataUrl 由 toBlob 异步补齐，避免同步 toDataURL 阻塞。
    canvas?: HTMLCanvasElement;
    // 画布内容版本号：每次改动画布内容 +1，让脏标记能识别「保存后再次编辑」。
    rev?: number;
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

export function filterString(adjust: PixelColorAdjust) {
    // 默认调整时不设置任何 filter：canvas filter 即使等值也会强制走软件滤镜管线，
    // 对大图逐像素处理，是预览卡顿的主因之一。
    const isDefault = adjust.brightness === 100 && adjust.contrast === 100 && adjust.saturate === 100 && !adjust.temperature;
    if (isDefault) return "none";
    const sepia = adjust.temperature > 0 ? Math.min(1, adjust.temperature / 100) * 0.45 : 0;
    const hue = adjust.temperature < 0 ? (adjust.temperature / 100) * 30 : 0;
    return `brightness(${adjust.brightness}%) contrast(${adjust.contrast}%) saturate(${adjust.saturate}%) sepia(${sepia}) hue-rotate(${hue}deg)`;
}

export function transformedSize(width: number, height: number, transform: PixelCanvasTransform) {
    return transform.rotation === 90 || transform.rotation === 270 ? { width: height, height: width } : { width, height };
}

/** 检测 RGBA 像素中是否存在非全不透明的像素（擦除洞/留白），用于 AI 参考图展平判断。 */
export function hasTransparentPixels(data: Uint8ClampedArray | Uint8Array): boolean {
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
    return false;
}

export type ContentBounds = { x: number; y: number; width: number; height: number };

/** 从 RGBA 像素中找出非透明内容的包围盒，用于保存时裁掉四周留白。全透明返回 null。 */
export function findContentBounds(data: Uint8ClampedArray | Uint8Array, width: number, height: number): ContentBounds | null {
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
            if (data[(row + x) * 4 + 3] > 0) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }
    return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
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

// ===== 原图坐标 <-> 图层图片像素坐标（擦除/选区操作共用） =====

/** 原图坐标 -> 图层图片像素坐标，含该图层的旋转与翻转。 */
export function layerToImage(
    value: { x: number; y: number },
    layer: PixelEditLayer,
    imageWidth: number,
    imageHeight: number,
) {
    let dx = value.x - (layer.x + layer.width / 2);
    let dy = value.y - (layer.y + layer.height / 2);
    const angle = (-layer.rotation * Math.PI) / 180;
    const rx = dx * Math.cos(angle) - dy * Math.sin(angle);
    const ry = dx * Math.sin(angle) + dy * Math.cos(angle);
    dx = layer.flipH ? -rx : rx;
    dy = layer.flipV ? -ry : ry;
    return { x: ((dx + layer.width / 2) / layer.width) * imageWidth, y: ((dy + layer.height / 2) / layer.height) * imageHeight };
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
export function sourceToPreview(point: { x: number; y: number }, width: number, height: number, transform: PixelCanvasTransform, previewScale: number, outW: number, outH: number, pan: { x: number; y: number } = { x: 0, y: 0 }) {
    let p = rotateXY(point.x - width / 2, point.y - height / 2, (transform.rotation * Math.PI) / 180);
    if (transform.flipH) p = { x: -p.x, y: p.y };
    if (transform.flipV) p = { x: p.x, y: -p.y };
    return { x: (p.x + outW / 2) * previewScale + pan.x, y: (p.y + outH / 2) * previewScale + pan.y };
}

// 预览 canvas 像素坐标 -> 原图坐标（sourceToPreview 的逆）
export function previewToSource(point: { x: number; y: number }, width: number, height: number, transform: PixelCanvasTransform, previewScale: number, outW: number, outH: number, pan: { x: number; y: number } = { x: 0, y: 0 }) {
    let p = { x: (point.x - pan.x) / previewScale - outW / 2, y: (point.y - pan.y) / previewScale - outH / 2 };
    if (transform.flipV) p = { x: p.x, y: -p.y };
    if (transform.flipH) p = { x: -p.x, y: p.y };
    p = rotateXY(p.x, p.y, (-transform.rotation * Math.PI) / 180);
    return { x: p.x + width / 2, y: p.y + height / 2 };
}

// 选中图层四角在预览 canvas 上的像素坐标，供绘制与命中检测
export function layerHandlePoints(layer: PixelEditLayer, transform: PixelCanvasTransform, previewScale: number, width: number, height: number, pan: { x: number; y: number } = { x: 0, y: 0 }) {
    const out = transformedSize(width, height, transform);
    return CORNERS.map((corner) => {
        const src = layerCornerSource(layer, corner);
        return { key: corner.key, ...sourceToPreview(src, width, height, transform, previewScale, out.width, out.height, pan) };
    });
}

/** 以屏幕点 anchor 为中心缩放时，保持该点下的内容不动所需的平移。 */
export function zoomPanAt(pan: { x: number; y: number }, anchor: { x: number; y: number }, oldScale: number, newScale: number) {
    const ratio = newScale / oldScale;
    return { x: anchor.x - (anchor.x - pan.x) * ratio, y: anchor.y - (anchor.y - pan.y) * ratio };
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
