import { expect, test } from "bun:test";
import { backupDraft, lengthOf, parseShots, readDraft, recoverDraft, restoreDraft, sliceShots, spliceShots, type Shot } from "./storyboard";

const shot: Shot = { image: 0, seconds: 5, caption: "商品", motion: "in" };

test("备份复用相同商品图，拒绝缺图和无效选区", async () => {
    const film = { images: ["data:image/jpeg;base64,/9j/2Q=="], shots: [shot] };
    const draft = { versions: [film, film], index: 1, part: null, prompt: "厨房", preset: 2 };
    const data = JSON.parse(await backupDraft(draft).text());
    expect(data.photos).toHaveLength(1);
    expect(restoreDraft(data)).toEqual(draft);
    expect(() => restoreDraft({ ...data, photos: [] })).toThrow();
    expect(() => restoreDraft({ ...data, part: 0 })).toThrow();
    expect(() => restoreDraft({ ...data, photos: ["https://example.org/image"] })).toThrow();
});

test("异常版本不阻塞其他版本，选区无效时不把局部指令套用到全场", () => {
    const broken = { images: [], shots: [shot] };
    const draft = { versions: [broken, { images: [], shots: [] }], index: 1, part: 4, prompt: "只改盖子", preset: 3 };
    expect(() => readDraft(draft)).toThrow();
    const result = recoverDraft(draft);
    expect(result.invalid).toEqual([1]);
    expect(result.draft).toEqual({ versions: [draft.versions[1]], index: 0, part: null, prompt: "", preset: 3 });
    expect(draft.versions).toHaveLength(2);
});

test("跨镜选区修改和再次裁切不会重置选区外的运动时间", () => {
    const original = [shot, { ...shot, image: 1 }];
    const edited = spliceShots(original, { start: 4, end: 7 }, [{ ...shot, seconds: 3, caption: "细节" }], 2);
    expect(lengthOf(edited)).toBe(10);
    expect(edited[0]).toEqual({ ...shot, seconds: 4, offset: 0, duration: 5 });
    expect(sliceShots(edited, 8, 10)).toEqual([{ ...shot, image: 1, seconds: 2, offset: 3, duration: 5 }]);
    expect(() => spliceShots(original, { start: 4, end: 7 }, [shot], 2)).toThrow();
});

test("拒绝多余字段、无效图片、越界裁切与过长分镜", () => {
    for (const patch of [{ source: 'file' }, { image: 1 }, { seconds: 0 }, { motion: '__proto__' }, { duration: 5, offset: 1 }, { caption: '\n' }]) {
        expect(() => parseShots([{ ...shot, ...patch }], 1)).toThrow();
    }
    expect(() => parseShots(Array(6).fill({ ...shot, seconds: 12 }), 1)).toThrow();
});
