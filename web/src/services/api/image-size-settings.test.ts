import assert from "node:assert/strict";
import test, { after } from "node:test";

const globals = ["window", "location", "localStorage", "HTMLAnchorElement", "document"] as const;
const savedGlobals = Object.fromEntries(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
after(() => {
    for (const key of globals) {
        const descriptor = savedGlobals[key];
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete (globalThis as Record<string, unknown>)[key];
    }
});

const storage = new Map<string, string>();
(globalThis as Record<string, unknown>).window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "http://localhost:2325/", origin: "http://localhost:2325" }, configurable: true });
(globalThis as Record<string, unknown>).localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
};
(globalThis as Record<string, unknown>).HTMLAnchorElement = class {};
(globalThis as Record<string, unknown>).document = { createElement: () => ({ click() {}, setAttribute() {}, style: {} }), createEvent: () => ({ initMouseEvent() {} }), body: { appendChild() {}, removeChild() {} } };

const { geminiImageSettings } = await import("./image.ts");

test("Nano Banana 3 原生精确像素只发 imageSize，不与 aspectRatio 同传；auto 不触发", () => {
    assert.deepEqual(geminiImageSettings("gemini-nano-banana-3", "auto", "1464x600", undefined, true), { imageSize: "1464x600" });
    assert.deepEqual(geminiImageSettings("gemini-nano-banana-3", "auto", "auto", undefined, true), {});
});

test("chat 比例模式下超宽横幅按模型白名单落 4:1，老模型仍落 21:9 且 2.5 不传清晰度档位", () => {
    assert.deepEqual(geminiImageSettings("gemini-3.1-flash-image", "auto", "3000x600", "3000x600"), { aspectRatio: "4:1", imageSize: "2K" });
    assert.deepEqual(geminiImageSettings("gemini-3-pro-image", "auto", "3000x600", "3000x600"), { aspectRatio: "21:9", imageSize: "2K" });
    assert.deepEqual(geminiImageSettings("gemini-2.5-flash-image", "auto", "970x300", "970x300"), { aspectRatio: "21:9" });
});

test("质量为 auto 时按长边推断清晰度档位（含 1152x2048 竖版 2K）", () => {
    assert.deepEqual(geminiImageSettings("gemini-3.1-flash-image", "auto", "1152x2048", "1152x2048"), { aspectRatio: "9:16", imageSize: "2K" });
    assert.deepEqual(geminiImageSettings("gemini-3.1-flash-image", "auto", "970x600", "970x600"), { aspectRatio: "3:2" });
    assert.deepEqual(geminiImageSettings("gemini-3.1-flash-image", "high", "970x600", "970x600"), { aspectRatio: "3:2", imageSize: "4K" });
});
