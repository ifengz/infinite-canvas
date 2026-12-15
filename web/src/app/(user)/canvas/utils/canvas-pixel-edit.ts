/** 像素编辑器图层：位置/尺寸/旋转都相对编辑画布左上角，画布原图尺寸即基准。 */
export type PixelEditLayer = {
    id: string;
    title: string;
    dataUrl: string;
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
    const sepia = adjust.temperature > 0 ? Math.min(1, adjust.temperature / 100) * 0.45 : 0;
    const hue = adjust.temperature < 0 ? (adjust.temperature / 100) * 30 : 0;
    return `brightness(${adjust.brightness}%) contrast(${adjust.contrast}%) saturate(${adjust.saturate}%) sepia(${sepia}) hue-rotate(${hue}deg)`;
}

export function transformedSize(width: number, height: number, transform: PixelCanvasTransform) {
    return transform.rotation === 90 || transform.rotation === 270 ? { width: height, height: width } : { width, height };
}

function loadImage(src: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("读取图片失败"));
        image.src = src;
    });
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
        const image: CanvasImageSource = options?.override?.layerId === layer.id ? options.override.source : await loadImage(layer.dataUrl);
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
