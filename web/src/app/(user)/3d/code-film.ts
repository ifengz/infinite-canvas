export type Part = { name: string; material: string; color: string; position: number[]; rotation?: number[] } & (
    | { shape: "box"; size: number[]; bevel?: number }
    | { shape: "sphere"; size: number[] }
    | { shape: "tube"; points: number[][]; radius: number }
    | { shape: "lathe"; profile: number[][] }
);
export type Plan = { product: string; setting: string; objects: Part[]; camera: { eye: number[]; target: number[]; lens: number } };

export const MAX_PLAN_BYTES = 1024 * 1024;
export const materials = ["metal", "steel", "ceramic", "glass", "plastic", "stone", "wood", "wall", "brass", "light"] as const;
const fields = { box: ["size", "bevel"], sphere: ["size"], tube: ["points", "radius"], lathe: ["profile"] };

function record(value: unknown, keys: string[]) {
    if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype || Object.keys(value).some((key) => !keys.includes(key))) {
        throw new Error("场景结构错误或含未知字段");
    }
    return value as Record<string, unknown>;
}

function text(value: unknown, limit: number) {
    if (typeof value !== "string" || !value.trim() || value.length > limit || /[\x00-\x1f]/.test(value)) throw new Error("场景名称或描述无效");
    return value.trim();
}

function numberIn(value: unknown, min: number, max = 2000) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new Error(`数值必须介于 ${min} 和 ${max} 之间`);
    return value;
}

function vector(value: unknown, min = -2000, length = 3) {
    if (!Array.isArray(value) || value.length !== length) throw new Error("坐标维度错误");
    return Array.from(value, (coordinate) => numberIn(coordinate, min));
}

function samePoint(left: number[], right: number[]) {
    return left.every((coordinate, index) => coordinate === right[index]);
}

function path(value: unknown, lathe: boolean) {
    if (!Array.isArray(value) || value.length < 2 || value.length > 96) throw new Error("每条轮廓需要 2 至 96 个点");
    const points = Array.from(value, (point) => vector(point, -2000, lathe ? 2 : 3));
    if (points.some((point, index) => index && samePoint(point, points[index - 1]))) throw new Error("轮廓相邻点不能重合");
    if (lathe && (points.some(([radius]) => radius < 0) || !points.some(([radius]) => radius >= 0.001))) throw new Error("旋转体半径无效");
    return points;
}

function parsePart(value: unknown): Part {
    const shape = (value as { shape?: unknown } | null)?.shape;
    if (shape !== "box" && shape !== "tube" && shape !== "sphere" && shape !== "lathe") throw new Error("不支持的部件形状");
    const part = record(value, ["name", "material", "color", "position", "rotation", "shape", ...fields[shape]]);
    const { material, color } = part;
    if (typeof material !== "string" || !materials.some((item) => item === material)) throw new Error("不支持的材质");
    if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error("部件颜色应为 #RRGGBB");
    const base = { name: text(part.name, 120), material, color, position: vector(part.position), ...("rotation" in part && { rotation: vector(part.rotation) }) };
    if (shape === "tube") return { ...base, shape, points: path(part.points, false), radius: numberIn(part.radius, 0.001) };
    if (shape === "lathe") return { ...base, shape, profile: path(part.profile, true) };
    const size = vector(part.size, 0.001);
    if (shape === "sphere") return { ...base, shape, size };
    return { ...base, shape, size, ...("bevel" in part && { bevel: numberIn(part.bevel, 0, Math.min(...size) / 2) }) };
}

export function parsePlan(value: unknown): Plan {
    const plan = record(value, ["product", "setting", "objects", "camera"]);
    const camera = record(plan.camera, ["eye", "target", "lens"]);
    const eye = vector(camera.eye), target = vector(camera.target);
    if (samePoint(eye, target)) throw new Error("相机不能位于对焦点");
    if (!Array.isArray(plan.objects) || !plan.objects.length || plan.objects.length > 750) throw new Error("场景需要 1 至 750 个部件");
    let count = 0;
    const objects = Array.from(plan.objects, (item) => {
        const part = parsePart(item);
        count += part.shape === "tube" ? part.points.length : part.shape === "lathe" ? part.profile.length : 0;
        if (count > 14000) throw new Error("管件与旋转体轮廓总点数不能超过 14000");
        return part;
    });
    const result = { product: text(plan.product, 500), setting: text(plan.setting, 500), objects, camera: { eye, target, lens: numberIn(camera.lens, 18, 120) } };
    if (new TextEncoder().encode(JSON.stringify(result)).byteLength > MAX_PLAN_BYTES) throw new Error("工程不能超过 1 MiB");
    return result;
}
