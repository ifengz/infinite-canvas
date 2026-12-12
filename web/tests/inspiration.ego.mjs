import assert from "node:assert/strict";

export async function checkInspiration(page) {
    assert.match(await page.url(), /^http:\/\/(localhost|127\.0\.0\.1):\d+\/canvas\/[^/]+$/);
    const button = 'button[title="灵感"]';
    await page.click(button);
    await page.waitForSelector('text="采集插件由管理员分发"');
    await page.waitForFunction(() => document.querySelector('[role=dialog] .ant-empty'));
    const count = () => page.evaluate(() => document.querySelectorAll('[role=dialog] button[aria-pressed]').length);
    const before = await count();
    const result = await page.evaluate(async () => {
        const send = (data) => new Promise((resolve, reject) => {
            const { port1, port2 } = new MessageChannel();
            const timeout = setTimeout(() => reject(new Error("receiver timeout")), 5000);
            port1.onmessage = (event) => { clearTimeout(timeout); port1.close(); resolve(event.data); };
            window.postMessage({ type: "canvas:inspiration", ...data }, location.origin, [port2]);
        });
        const { session } = await send({ connect: true });
        const response = await fetch("/commerce-mist.webp");
        if (!response.ok) throw new Error("missing dev image");
        const image = new File([await response.blob(), crypto.randomUUID()], "test.webp", { type: "image/webp" });
        const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(image);
        });
        const payload = { session, base64, sourceUrl: "https://huaban.com/discovery", sourceImageUrl: "https://huaban.com/image" };
        const stale = await send({ ...payload, session: "expired" });
        const transfer = new DataTransfer();
        transfer.items.add(image);
        const incoming = send(payload);
        document.querySelector('[role=dialog] [data-canvas-no-zoom]').dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true }));
        const first = await incoming;
        const duplicate = await send(payload);
        const decode = window.createImageBitmap;
        window.createImageBitmap = async (blob) => {
            const bitmap = await decode(blob);
            window.dispatchEvent(new StorageEvent("storage", { key: "infinite-canvas-auth-token-v1" }));
            return bitmap;
        };
        let interrupted;
        try {
            const different = btoa(atob(base64) + "second");
            interrupted = await send({ ...payload, base64: different });
        } finally {
            window.createImageBitmap = decode;
        }
        const changed = await send(payload);
        return { stale, first, duplicate, interrupted, changed };
    });
    assert.match(result.stale.error, /重新连接/);
    assert.equal(typeof result.first.saved, "boolean");
    assert.equal(result.duplicate.saved, false);
    assert.match(result.interrupted.error, /账号已变更/);
    assert.match(result.changed.error, /账号已变更/);
    await page.waitForFunction(() => !document.querySelector('[role=dialog] .ant-modal-close[disabled]') && document.querySelector('[role=dialog] .ant-modal-close'));
    assert.equal(await count(), before + 1);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(button);
    await page.click(button);
    await page.waitForFunction((expected) => document.querySelectorAll('[role=dialog] img').length === expected && document.querySelector('[role=dialog] img')?.naturalWidth > 0, before + 1);
    return { before, afterReload: await count(), ...result };
}
