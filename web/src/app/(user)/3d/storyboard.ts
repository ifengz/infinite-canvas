export const motions = { still: "固定", in: "推近", out: "拉远", left: "左移", right: "右移" };
export type Shot = { image: number; seconds: number; motion: keyof typeof motions; caption: string; offset?: number; duration?: number };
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
