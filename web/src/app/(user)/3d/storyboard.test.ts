import { expect, test } from "bun:test";
import { lengthOf, parseShots, sliceShots, spliceShots, type Shot } from "./storyboard";

const shot: Shot = { image: 0, seconds: 5, caption: "商品", motion: "in" };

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
