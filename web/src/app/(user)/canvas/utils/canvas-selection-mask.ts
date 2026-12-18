// 选择工具共用的像素级选区算法。mask.data 为 0/255 的 alpha，坐标空间是图层原图像素。
// 颜色距离用 YCbCr 加权：亮度权重低、色度权重高。同一物体受光/阴影亮度变化大但色相一致，
// 能整块选中；不同色相（如蓝色背景）会被色度拉开；透明区与非透明区绝不互通。

export type MaskBuffer = { width: number; height: number; data: Uint8Array };
export type MaskVisual = { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number };

// 容差滑杆(2~100) 映射到色距阈值。
const thresholdOf = (tolerance: number) => tolerance * 1.8;

// 3x3 多数滤波：去掉孤立噪点与两像素毛刺、让选区边缘更顺。数据为 0/255，直接求和比较避免 9 次分支。
// 阈值取 3/9（765）：只清掉邻域内少于 3 个选中像素的孤立点，保住 1px 细线与 2x2 小物体不被整块擦掉。
function smoothMask(data: Uint8Array, w: number, h: number) {
    const src = data.slice();
    let kept = 0;
    for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
            const i = row + x;
            const sum = src[i - w - 1] + src[i - w] + src[i - w + 1]
                + src[i - 1] + src[i] + src[i + 1]
                + src[i + w - 1] + src[i + w] + src[i + w + 1];
            const on = src[i] !== 0 && sum >= 765;
            data[i] = on ? 255 : 0;
            if (on) kept++;
        }
    }
    // 极小选区（如单像素、1x2）平滑后会被抹空：此时保留原选区，平滑不能把选区变没。
    if (!kept) data.set(src);
}

// 填孔洞：先从图像边缘泛洪标记外部未选区；limit 为 Infinity 时填全部封闭孔洞，否则只填面积 <= limit 的小孔洞。
// state 复用为访问标记（0 未访问 / 1 已选 / 2 已访问未选），scratch 为长度 w*h 的复用队列。
function fillHoles(mask: Uint8Array, state: Uint8Array, w: number, h: number, limit: number, scratch: Int32Array) {
    const total = w * h;
    let head = 0, tail = 0;
    const seed = (i: number) => { if (state[i] === 0) { state[i] = 2; scratch[tail++] = i; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (head < tail) {
        const idx = scratch[head++];
        const y = (idx / w) | 0, x = idx - y * w;
        if (x > 0) seed(idx - 1);
        if (x < w - 1) seed(idx + 1);
        if (y > 0) seed(idx - w);
        if (y < h - 1) seed(idx + w);
    }
    if (limit === Infinity) {
        for (let i = 0; i < total; i++) if (state[i] === 0) { state[i] = 1; mask[i] = 255; }
        return;
    }
    for (let i = 0; i < total; i++) {
        if (state[i] !== 0) continue;
        head = 0; tail = 1; scratch[0] = i; state[i] = 2;
        while (head < tail) {
            const idx = scratch[head++];
            const y = (idx / w) | 0, x = idx - y * w;
            if (x > 0) seed(idx - 1);
            if (x < w - 1) seed(idx + 1);
            if (y > 0) seed(idx - w);
            if (y < h - 1) seed(idx + w);
        }
        if (tail <= limit) for (let k = 0; k < tail; k++) mask[scratch[k]] = 255;
    }
}

const aligned4 = (a: Uint8Array, b: Uint8Array, c?: Uint8Array) => ((a.byteOffset | b.byteOffset | (c ? c.byteOffset : 0)) & 3) === 0;

/** 合并多个 mask（并集）。 */
export function mergeMasks(...masks: MaskBuffer[]): MaskBuffer {
    if (!masks.length) return { width: 0, height: 0, data: new Uint8Array(0) };
    const { width, height } = masks[0];
    const data = new Uint8Array(width * height);
    const n = data.length;
    for (const mask of masks) {
        if (mask.width !== width || mask.height !== height) continue;
        if (aligned4(data, mask.data)) {
            const words = n >>> 2;
            const out = new Uint32Array(data.buffer, data.byteOffset, words);
            const src = new Uint32Array(mask.data.buffer, mask.data.byteOffset, words);
            for (let i = 0; i < words; i++) out[i] |= src[i];
            for (let i = words * 4; i < n; i++) data[i] |= mask.data[i];
        } else {
            for (let i = 0; i < n; i++) data[i] |= mask.data[i];
        }
    }
    return { width, height, data };
}

export type SelectMode = "new" | "add" | "subtract";

/** 选区是否包含至少一个像素；空 mask（如减选减光了）不应被当成有效选区。 */
export function maskHasPixels(mask: MaskBuffer): boolean {
    const data = mask.data;
    for (let i = 0; i < data.length; i++) if (data[i]) return true;
    return false;
}

/** 按选区模式合并：new 替换；add 并集；subtract 从原选区减去新选区（原选区为空时返回 null 表示不改变选区）。 */
export function combineMasks(base: MaskBuffer | null, mask: MaskBuffer, mode: SelectMode): MaskBuffer | null {
    if (mode === "new") return mask;
    const usable = base && base.width === mask.width && base.height === mask.height;
    if (mode === "add") return usable ? mergeMasks(base!, mask) : mask;
    if (!usable) return null;
    const n = base!.data.length;
    const data = new Uint8Array(n);
    if (aligned4(base!.data, mask.data, data)) {
        const words = n >>> 2;
        const a = new Uint32Array(base!.data.buffer, base!.data.byteOffset, words);
        const b = new Uint32Array(mask.data.buffer, mask.data.byteOffset, words);
        const out = new Uint32Array(data.buffer, data.byteOffset, words);
        for (let i = 0; i < words; i++) out[i] = a[i] & ~b[i];
        for (let i = words * 4; i < n; i++) data[i] = base!.data[i] && !mask.data[i] ? 255 : 0;
    } else {
        for (let i = 0; i < n; i++) data[i] = base!.data[i] && !mask.data[i] ? 255 : 0;
    }
    return { width: base!.width, height: base!.height, data };
}

/** 快速选择会话：降采样图上按笔画采样颜色做增量区域生长，可分段推进（拖动中实时预览）。 */
export type QuickSelection = {
    width: number;
    height: number;
    /** 加入笔画点（原图坐标），笔刷圆盘内的颜色会并入前景色表。 */
    addPoint: (x: number, y: number, radius: number) => void;
    /** 继续生长最多 budget 个像素，返回是否还有待扩散的像素。 */
    step: (budget?: number) => boolean;
    /** 当前选区的实时视图（共享内部缓冲，不拷贝，仅用于拖动预览）。 */
    peek: () => MaskBuffer;
    /** 生长到底并填补内部孔洞，返回最终选区（降采样尺寸）。auto：选区碰到图像边缘（多为背景）只填小孔洞，否则填全部封闭孔洞。 */
    finish: (fill?: "all" | "small" | "auto") => MaskBuffer;
};

type SmallImage = { maxSide: number; width: number; height: number; data: Uint8ClampedArray; ycc: Int16Array; scale: number };
// 面积平均降采样：4K 图缩到 1024 长边，既保留颜色又让后续生长够快。
// 按 ImageData 引用缓存，同一张图层多次点击/拖动不重复降采样；同时缓存每像素 YCbCr，生长热循环不再重复算颜色。
const smallCache = new WeakMap<ImageData, SmallImage>();

function computeYcc(px: Uint8ClampedArray, total: number) {
    const ycc = new Int16Array(total * 3);
    for (let i = 0, o = 0; i < total; i++, o += 3) {
        const p = i * 4;
        const r = px[p], g = px[p + 1], b = px[p + 2];
        const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        ycc[o] = y; ycc[o + 1] = b - y; ycc[o + 2] = r - y;
    }
    return ycc;
}

function downsample(image: ImageData, maxSide: number): SmallImage {
    const cached = smallCache.get(image);
    if (cached && cached.maxSide === maxSide) return cached;
    const { width: w, height: h, data: px } = image;
    const scale = Math.min(1, maxSide / Math.max(w, h));
    if (scale === 1) {
        const same: SmallImage = { maxSide, width: w, height: h, data: px, ycc: computeYcc(px, w * h), scale: 1 };
        smallCache.set(image, same);
        return same;
    }
    const sw = Math.max(1, Math.round(w * scale)), sh = Math.max(1, Math.round(h * scale));
    const out = new Uint8ClampedArray(sw * sh * 4);
    // 预先算好每个目标像素对应的源像素区间，避免内层循环反复做除法。
    const x0s = new Int32Array(sw), x1s = new Int32Array(sw);
    for (let x = 0; x < sw; x++) {
        const x0 = Math.floor(x * w / sw);
        x0s[x] = x0;
        x1s[x] = Math.max(x0 + 1, Math.floor((x + 1) * w / sw));
    }
    for (let y = 0; y < sh; y++) {
        const y0 = Math.floor(y * h / sh), y1 = Math.max(y0 + 1, Math.floor((y + 1) * h / sh));
        for (let x = 0; x < sw; x++) {
            const x0 = x0s[x], x1 = x1s[x];
            let r = 0, g = 0, b = 0, a = 0, n = 0;
            for (let yy = y0; yy < y1; yy++) {
                let i = (yy * w + x0) * 4;
                for (let xx = x0; xx < x1; xx++, i += 4) {
                    r += px[i]; g += px[i + 1]; b += px[i + 2]; a += px[i + 3]; n++;
                }
            }
            const inv = 1 / n;
            const o = (y * sw + x) * 4;
            out[o] = r * inv; out[o + 1] = g * inv; out[o + 2] = b * inv; out[o + 3] = a * inv;
        }
    }
    const result: SmallImage = { maxSide, width: sw, height: sh, data: out, ycc: computeYcc(out, sw * sh), scale: sw / w };
    smallCache.set(image, result);
    return result;
}

/** 预热：提前完成降采样与颜色预计算（切换智能工具后在空闲时调用），首次点击不用等。 */
export function prepareSelectionImage(image: ImageData, maxSide = 1024) {
    downsample(image, maxSide);
}

export function createQuickSelection(image: ImageData, tolerance: number, maxSide = 1024): QuickSelection {
    const src = downsample(image, maxSide);
    const w = src.width, h = src.height, px = src.data, ycc = src.ycc;
    const total = w * h;
    const sx = w / image.width, sy = h / image.height;
    const state = new Uint8Array(total); // 0 未选 1 已选（finish 填洞时 2 表示已访问未选）
    const maskData = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0, tail = 0;
    const maxCenters = 24;
    const centers = new Float64Array(maxCenters * 3); // 前景色表，存 Y/Cb/Cr
    let centerCount = 0;
    const threshold = thresholdOf(tolerance);
    const thr2 = threshold * threshold;
    // 强边缘阻挡阈值：相邻像素色距超过它就不跨过去（防止同色背景被一路吃穿）。
    const edge2 = thr2 * 4;
    const dedupe2 = thr2 * 0.25;

    const addCenterAt = (pi: number) => {
        if (px[pi * 4 + 3] === 0) return;
        const p3 = pi * 3;
        const py = ycc[p3], pcb = ycc[p3 + 1], pcr = ycc[p3 + 2];
        for (let c = 0; c < centerCount; c += 3) {
            const dy = py - centers[c], dcb = pcb - centers[c + 1], dcr = pcr - centers[c + 2];
            if (0.5 * dy * dy + 1.8 * dcb * dcb + 1.8 * dcr * dcr <= dedupe2) return;
        }
        if (centerCount < maxCenters * 3) {
            centers[centerCount++] = py; centers[centerCount++] = pcb; centers[centerCount++] = pcr;
        }
    };

    const tryPush = (nidx: number, cy: number, ccb: number, ccr: number) => {
        if (state[nidx] !== 0) return;
        if (px[nidx * 4 + 3] === 0) return;
        const n3 = nidx * 3;
        const ny = ycc[n3], ncb = ycc[n3 + 1], ncr = ycc[n3 + 2];
        const edy = ny - cy, edcb = ncb - ccb, edcr = ncr - ccr;
        if (0.5 * edy * edy + 1.8 * edcb * edcb + 1.8 * edcr * edcr > edge2) return;
        for (let c = 0; c < centerCount; c += 3) {
            const dy = ny - centers[c], dcb = ncb - centers[c + 1], dcr = ncr - centers[c + 2];
            if (0.5 * dy * dy + 1.8 * dcb * dcb + 1.8 * dcr * dcr <= thr2) {
                state[nidx] = 1;
                maskData[nidx] = 255;
                queue[tail++] = nidx;
                return;
            }
        }
    };

    const grow = (limit: number) => {
        let processed = 0;
        while (head < tail && processed < limit) {
            const idx = queue[head++];
            const y = (idx / w) | 0, x = idx - y * w;
            const c3 = idx * 3;
            const cy = ycc[c3], ccb = ycc[c3 + 1], ccr = ycc[c3 + 2];
            if (x > 0) tryPush(idx - 1, cy, ccb, ccr);
            if (x < w - 1) tryPush(idx + 1, cy, ccb, ccr);
            if (y > 0) tryPush(idx - w, cy, ccb, ccr);
            if (y < h - 1) tryPush(idx + w, cy, ccb, ccr);
            processed++;
        }
    };

    const maskView: MaskBuffer = { width: w, height: h, data: maskData };

    return {
        width: w,
        height: h,
        addPoint(x, y, radius) {
            const cx = Math.floor(x * sx), cy = Math.floor(y * sy);
            if (cx < 0 || cy < 0 || cx >= w || cy >= h) return;
            const r = Math.max(1, Math.round(radius * sx));
            const ci = cy * w + cx;
            // 透明处落笔不选也不取色：否则会把透明像素的 RGB 当参照，把附近深色像素误加进前景色表。
            if (px[ci * 4 + 3] === 0) return;
            if (state[ci] === 0) {
                state[ci] = 1; maskData[ci] = 255; queue[tail++] = ci;
            }
            // 落笔点周围小范围取样并入前景色表：只并入与落笔点颜色接近的像素，覆盖对象局部明暗变化；
            // 取样范围固定为几个像素，避免大笔刷把旁边对象（镜头、丝带）的颜色带进选区。
            const ci3 = ci * 3;
            const sy0 = ycc[ci3], scb = ycc[ci3 + 1], scr = ycc[ci3 + 2];
            addCenterAt(ci);
            const sr = Math.min(r, 3), sr2 = sr * sr;
            for (let dy = -sr; dy <= sr; dy++) {
                for (let dx = -sr; dx <= sr; dx++) {
                    if (!dx && !dy) continue;
                    if (dx * dx + dy * dy > sr2) continue;
                    const nx = cx + dx, ny = cy + dy;
                    if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
                    const ni = ny * w + nx;
                    if (px[ni * 4 + 3] === 0) continue;
                    const n3 = ni * 3;
                    const dy2 = ycc[n3] - sy0, dcb2 = ycc[n3 + 1] - scb, dcr2 = ycc[n3 + 2] - scr;
                    if (0.5 * dy2 * dy2 + 1.8 * dcb2 * dcb2 + 1.8 * dcr2 * dcr2 <= thr2) addCenterAt(ni);
                }
            }
        },
        step(budget = 40000) {
            grow(budget);
            return head < tail;
        },
        peek() {
            return maskView;
        },
        finish(fill = "all") {
            grow(Infinity);
            let mode: "all" | "small" = fill === "all" ? "all" : "small";
            if (fill === "auto") {
                let touches = false;
                for (let x = 0; x < w && !touches; x++) if (state[x] || state[(h - 1) * w + x]) touches = true;
                for (let y = 0; y < h && !touches; y++) if (state[y * w] || state[y * w + w - 1]) touches = true;
                mode = touches ? "small" : "all";
            }
            // 填洞：all 填满所有封闭孔洞（对象内部花纹/高光）；small 只填约 0.3% 面积的小孔洞，
            // 避免把被围住的大对象（如选背景时的相机）吞进选区。
            fillHoles(maskData, state, w, h, mode === "all" ? Infinity : Math.max(24, Math.round(total * 0.003)), queue);
            smoothMask(maskData, w, h);
            return { width: w, height: h, data: maskData };
        },
    };
}

/** 单点智能选区（魔棒/对象选择共用）：以点击处小圆盘为前景种子，按容差与强边缘阻挡生长，填洞并平滑放大回原图尺寸。 */
export function selectRegionAt(image: ImageData, x: number, y: number, tolerance: number, seedRatio: number, fill: "all" | "small" | "auto" = "auto"): MaskBuffer {
    const session = createQuickSelection(image, tolerance, 1024);
    session.addPoint(x, y, Math.max(2, Math.min(image.width, image.height) * seedRatio));
    return upscaleMask(session.finish(fill), image.width, image.height);
}

// 复用画布与 ImageData：4K 图每次新建几十 MB 的 ImageData 会造成明显 GC 卡顿。
let upSmallCanvas: HTMLCanvasElement | null = null;
let upSmallImage: ImageData | null = null;
let upBigCanvas: HTMLCanvasElement | null = null;

/** 把降采样 mask 平滑放大回原图尺寸，按 128 阈值二值化，边界比最近邻更自然。 */
export function upscaleMask(mask: MaskBuffer, width: number, height: number): MaskBuffer {
    if (mask.width === width && mask.height === height) return mask;
    if (typeof document === "undefined") return mask;
    if (!upSmallCanvas) upSmallCanvas = document.createElement("canvas");
    if (upSmallCanvas.width !== mask.width || upSmallCanvas.height !== mask.height) {
        upSmallCanvas.width = mask.width;
        upSmallCanvas.height = mask.height;
        upSmallImage = null;
    }
    const sctx = upSmallCanvas.getContext("2d");
    if (!sctx) return mask;
    if (!upSmallImage) upSmallImage = sctx.createImageData(mask.width, mask.height);
    const simg = new Uint32Array(upSmallImage.data.buffer);
    simg.fill(0x00ffffff);
    const md = mask.data;
    for (let i = 0; i < md.length; i++) if (md[i]) simg[i] = 0xffffffff;
    sctx.putImageData(upSmallImage, 0, 0);
    if (!upBigCanvas) upBigCanvas = document.createElement("canvas");
    if (upBigCanvas.width !== width || upBigCanvas.height !== height) {
        upBigCanvas.width = width;
        upBigCanvas.height = height;
    }
    const ctx = upBigCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return mask;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(upSmallCanvas, 0, 0, width, height);
    const alpha = new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
    const out = new Uint8Array(width * height);
    for (let i = 0; i < out.length; i++) if ((alpha[i] >>> 24) >= 128) out[i] = 255;
    return { width, height, data: out };
}

/** mask -> canvas，alpha 直接取 mask。rgb 默认蓝色用于选区覆盖显示，也可传填充色。 */
export function maskToCanvas(mask: MaskBuffer, rgb: [number, number, number] = [37, 99, 235]): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = mask.width;
    canvas.height = mask.height;
    const context = canvas.getContext("2d");
    if (context) {
        const image = context.createImageData(mask.width, mask.height);
        const out = new Uint32Array(image.data.buffer);
        const solid = (rgb[0] | (rgb[1] << 8) | (rgb[2] << 16) | 0xff000000) >>> 0;
        const data = mask.data;
        for (let i = 0; i < data.length; i++) out[i] = data[i] ? solid : 0;
        context.putImageData(image, 0, 0);
    }
    return canvas;
}

const TINT_BLUE = (59 | (130 << 8) | (246 << 16) | (60 << 24)) >>> 0;
const ANT_WHITE = 0xffffffff;
const ANT_DARK = 0xff181818;

let visualCanvas: HTMLCanvasElement | null = null;
let visualImage: ImageData | null = null;

/** 生成选区可视化：只裁剪到选区外接矩形，内部铺淡蓝、边缘画黑白蚂蚁线，任何底色上都清晰。 */
export function maskVisual(mask: MaskBuffer): MaskVisual {
    const { width: w, height: h, data } = mask;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
        const row = y * w;
        let first = 0;
        while (first < w && !data[row + first]) first++;
        if (first === w) continue;
        let last = w - 1;
        while (!data[row + last]) last--;
        if (first < minX) minX = first;
        if (last > maxX) maxX = last;
        if (y < minY) minY = y;
        maxY = y;
    }
    if (maxX < 0) return { canvas: visualCanvas || (visualCanvas = document.createElement("canvas")), x: 0, y: 0, w: 0, h: 0 };
    const x0 = Math.max(0, minX - 1), y0 = Math.max(0, minY - 1);
    const x1 = Math.min(w - 1, maxX + 1), y1 = Math.min(h - 1, maxY + 1);
    const vw = x1 - x0 + 1, vh = y1 - y0 + 1;
    if (!visualCanvas) visualCanvas = document.createElement("canvas");
    if (visualCanvas.width !== vw || visualCanvas.height !== vh) {
        visualCanvas.width = vw;
        visualCanvas.height = vh;
        visualImage = null;
    }
    const ctx = visualCanvas.getContext("2d");
    if (!ctx) return { canvas: visualCanvas, x: x0, y: y0, w: 0, h: 0 };
    if (!visualImage) visualImage = ctx.createImageData(vw, vh);
    const out = new Uint32Array(visualImage.data.buffer);
    const twoW = w * 2;
    for (let y = y0; y <= y1; y++) {
        const row = y * w;
        const yEdge = y < 2 || y > h - 3;
        let o = (y - y0) * vw;
        for (let x = x0; x <= x1; x++, o++) {
            const idx = row + x;
            if (!data[idx]) { out[o] = 0; continue; }
            const boundary = yEdge || x < 2 || x > w - 3
                || !data[idx - 1] || !data[idx + 1] || !data[idx - w] || !data[idx + w]
                || !data[idx - 2] || !data[idx + 2] || !data[idx - twoW] || !data[idx + twoW];
            out[o] = boundary ? ((((x + y) >> 2) & 1) === 0 ? ANT_WHITE : ANT_DARK) : TINT_BLUE;
        }
    }
    ctx.putImageData(visualImage, 0, 0);
    return { canvas: visualCanvas, x: x0, y: y0, w: vw, h: vh };
}

/** 轻量预览着色器：复用一块画布和 ImageData，把 mask 实时涂成指定颜色（拖动快速选择时每帧调用，不做蚂蚁线）。 */
export function createMaskTinter(): (mask: MaskBuffer, argb: number) => HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    let ctx: CanvasRenderingContext2D | null = null;
    let image: ImageData | null = null;
    return (mask, argb) => {
        if (canvas.width !== mask.width || canvas.height !== mask.height) {
            canvas.width = mask.width;
            canvas.height = mask.height;
            image = null;
        }
        if (!ctx) ctx = canvas.getContext("2d");
        if (!ctx) return canvas;
        if (!image) image = ctx.createImageData(mask.width, mask.height);
        const out = new Uint32Array(image.data.buffer);
        const data = mask.data;
        const color = argb >>> 0;
        for (let i = 0; i < data.length; i++) out[i] = data[i] ? color : 0;
        ctx.putImageData(image, 0, 0);
        return canvas;
    };
}
