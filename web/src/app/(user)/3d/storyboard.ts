import { getDataUrlByteSize } from "@/lib/image-utils";
import { parsePlan, type Plan } from "./code-film";

export const motions = { still: "固定", in: "推近", out: "拉远", left: "左移", right: "右移" };
export type Shot = { image: number; seconds: number; motion: keyof typeof motions; caption: string; offset?: number; duration?: number };
export type Film = { images: string[]; shots: Shot[]; plan?: Plan };
export type Draft = { versions: Film[]; index: number; prompt: string; preset: number; part: number | null };
export const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
export type Range = { start: number; end: number };
export const presets = [
    { label: "主图视频", width: 1920, height: 1080 },
    { label: "高级 A+ 视频", width: 1920, height: 1080 },
    { label: "品牌推广广告", width: 1280, height: 720 },
    { label: "品牌推广广告 HD", width: 1920, height: 1080 },
    { label: "商品使用演示", width: 1280, height: 720 },
    { label: "竖版广告", width: 1080, height: 1920 },
    { label: "方形短片", width: 1080, height: 1080 },
];

export function lengthOf(shots: Shot[]) {
    return shots.reduce((sum, shot) => sum + shot.seconds, 0);
}

function readFilm(film: Film): Film {
    if (!Array.isArray(film?.images) || film.images.length > 6 || !Array.isArray(film.shots)) throw new Error("分镜或素材格式不正确");
    for (const image of film.images) {
        if (typeof image !== "string" || !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]*={0,2}$/.test(image) || getDataUrlByteSize(image) > 2 * 1024 * 1024) throw new Error("商品图格式或大小不正确");
    }
    if (film.plan !== undefined && film.shots.length) throw new Error("三维场景不能混用静图分镜");
    return { images: film.images, shots: film.shots.length ? parseShots(film.shots, film.images.length) : [], plan: film.plan === undefined ? undefined : parsePlan(film.plan) };
}

export function readDraft(value: Draft): Draft {
    if (!Array.isArray(value?.versions) || value.versions.length > 16 || !Number.isInteger(value.index) || !value.versions[value.index] || !Number.isInteger(value.preset) || !presets[value.preset] || typeof value.prompt !== "string" || value.prompt.length > 6000) throw new Error("工程格式不正确");
    const versions = value.versions.map(readFilm);
    const part = value.part ?? null;
    if (part !== null && (!Number.isInteger(part) || !versions[value.index].plan?.objects[part])) throw new Error("草稿选中的部件不存在");
    return { versions, index: value.index, preset: value.preset, prompt: value.prompt, part };
}

export function recoverDraft(value: Draft) {
    const versions: Film[] = [];
    let index = -1;
    const invalid: number[] = [];
    if (Array.isArray(value?.versions)) value.versions.slice(0, 16).forEach((film, position) => {
        try {
            versions.push(readFilm(film));
            if (position === value.index) index = versions.length - 1;
        } catch { invalid.push(position + 1); }
    });
    const preset = Number.isInteger(value?.preset) && presets[value.preset] ? value.preset : 0;
    const draft: Draft = { versions, index: index < 0 ? versions.length - 1 : index, preset, prompt: "", part: null };
    if (index >= 0 && typeof value.prompt === "string" && value.prompt.length <= 6000 && (value.part == null || (Number.isInteger(value.part) && versions[index].plan?.objects[value.part]))) {
        draft.prompt = value.prompt;
        draft.part = value.part ?? null;
    }
    return { draft, invalid };
}

export function backupDraft(draft: Draft) {
    const photos = [...new Set(draft.versions.flatMap(film => film.images))];
    const versions = draft.versions.map(film => ({ ...film, images: film.images.map(src => photos.indexOf(src)) }));
    const file = new Blob([JSON.stringify({ format: "director-v1", ...draft, photos, versions })], { type: "application/json" });
    if (file.size > MAX_BACKUP_BYTES) throw new Error("完整备份超过 64 MiB，请单独导出场景");
    return file;
}

export function restoreDraft(value: { format: string; photos: string[]; versions: (Omit<Film, "images"> & { images: number[] })[]; index: number; preset: number; prompt: string; part: number | null }) {
    if (value?.format !== "director-v1" || !Array.isArray(value.photos) || value.photos.length > 96 || !Array.isArray(value.versions) || value.versions.length > 16) throw new Error("无效的导演台备份");
    const versions = value.versions.map(film => {
        if (!Array.isArray(film?.images) || film.images.length > 6) throw new Error("商品图列表无效");
        return { ...film, images: film.images.map(index => {
            if (typeof index !== "number" || !Number.isInteger(index) || !value.photos[index]) throw new Error("备份缺少商品图");
            return value.photos[index];
        }) };
    });
    return readDraft({ ...value, versions });
}

export function parseShots(value: unknown, imageCount: number): Shot[] {
    if (!Array.isArray(value) || !value.length || value.length > 12) throw new Error("成片需保留 1 至 12 个镜头");
    const shots = Array.from(value, (shot, index): Shot => {
        const invalid = () => new Error(`镜头 ${index + 1} 的商品图、时长、运镜或字幕无效`);
        if (!shot || typeof shot !== "object" || Object.keys(shot).some(key => !["image", "seconds", "motion", "caption", "offset", "duration"].includes(key))) throw invalid();
        const { image, seconds, motion, caption, offset, duration } = shot;
        if (!Number.isInteger(image) || image < 0 || image >= imageCount || !Number.isInteger(seconds) || seconds < 1 || seconds > 15) throw invalid();
        if (typeof motion !== "string" || !Object.hasOwn(motions, motion) || typeof caption !== "string" || caption.length > 40 || /[\u0000-\u001f\u2028\u2029]/.test(caption)) throw invalid();
        if (offset !== undefined || duration !== undefined) {
            if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(duration) || duration > 15 || offset + seconds > duration) throw invalid();
            return { image, seconds, motion, caption, offset, duration };
        }
        return { image, seconds, motion, caption };
    });
    if (lengthOf(shots) > 60) throw new Error("成片最长 60 秒");
    return shots;
}

export function sliceShots(shots: Shot[], start: number, end: number): Shot[] {
    let cursor = 0;
    return shots.flatMap(shot => {
        const skip = Math.max(0, start - cursor);
        const seconds = Math.min(end - cursor, shot.seconds) - skip;
        cursor += shot.seconds;
        if (seconds <= 0) return [];
        return seconds === shot.seconds ? [shot] : [{ ...shot, seconds, offset: (shot.offset ?? 0) + skip, duration: shot.duration ?? shot.seconds }];
    });
}

export function spliceShots(shots: Shot[], range: Range, replacement: Shot[], imageCount: number) {
    const { start, end } = range;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > lengthOf(shots) || start >= end || lengthOf(replacement) !== end - start) throw new Error("局部修改必须保留选区时长");
    return parseShots([...sliceShots(shots, 0, start), ...replacement, ...sliceShots(shots, end, lengthOf(shots))], imageCount);
}
