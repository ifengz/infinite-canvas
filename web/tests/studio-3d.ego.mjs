import assert from "node:assert/strict";

export async function checkViewportDraws(page) {
    assert.match(await page.url(), /^http:\/\/(localhost|127\.0\.0\.1):(2325|2327)\/3d\/modeling$/);
    const probe = () => {
        window.gridDraws = 0;
        const gl = WebGL2RenderingContext.prototype;
        const draw = gl.drawArrays;
        gl.drawArrays = function (...args) {
            if (args[0] === this.POINTS && this.canvas.getAttribute('aria-label') === '3D 视窗') window.gridDraws++;
            return draw.apply(this, args);
        };
    };
    const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(${probe})()` });
    try {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.gridDraws > 0);
        const result = await page.evaluate(async () => {
            const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
            await frame();
            await frame();
            const initial = window.gridDraws;
            const canvas = document.querySelector('canvas[aria-label="3D 视窗"]');
            for (let step = 0; step < 6; step++) canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 2, cancelable: true }));
            await frame();
            await frame();
            return { initial, zoom: window.gridDraws - initial };
        });
        assert.deepEqual(result, { initial: 1, zoom: 1 });
        return result;
    } finally {
        await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
        await page.reload({ waitUntil: 'domcontentloaded' });
    }
}

export async function checkEditor(page) {
    assert.match(await page.url(), /^http:\/\/(localhost|127\.0\.0\.1):(2325|2327)\/3d\/modeling$/);
    const button = (label) => `button[aria-label="${label}"]`;
    const field = (label) => `input[aria-label="${label}"]`;
    const list = 'select[aria-label="场景对象"]';
    await page.waitForSelector('canvas[aria-label="3D 视窗"]');
    assert.equal(await page.evaluate((selector) => Boolean(document.querySelector(selector)), list), false, "需使用无草稿的开发账号");
    const selected = () => page.evaluate((selector) => document.querySelector(selector).value, list);
    const width = () => page.evaluate((selector) => document.querySelector(selector).valueAsNumber, field("尺寸X"));
    const saved = () => page.waitForFunction(() => document.body.innerText.includes("已保存至本机"));
    await page.click(button("添加方块"));
    const box = await selected();
    await page.click(button("添加球体"));
    const sphere = await selected();
    assert.ok(box && sphere && box !== sphere);
    await page.click(button("锁定"));
    await page.selectOption(list, box);
    for (let step = 1; step <= 10; step++) {
        await page.fill(field("尺寸X"), String(1 + step / 20));
        await page.press(field("尺寸X"), "Enter");
        assert.equal(await width(), 1 + step / 20);
        assert.equal(await selected(), box);
    }
    await page.click(button("撤销"));
    assert.equal(await width(), 1.45);
    await page.click(button("重做"));
    assert.equal(await width(), 1.5);
    await page.selectOption('select[aria-label="恢复此对象"]', "3");
    assert.equal(await width(), 1);
    await page.selectOption(list, sphere);
    assert.equal(await width(), 1);
    assert.ok(await page.evaluate((selector) => document.querySelector(selector).matches(":disabled"), field("尺寸X")));
    await page.click(button("解锁"));
    await saved();
    await page.reload();
    await page.waitForSelector(list);
    assert.equal(await selected(), sphere);
    assert.equal(await width(), 1);
    assert.equal(await page.evaluate((selector) => document.querySelector(selector).options.length, list), 3);
    console.log("10 次编辑、撤销重做、单对象恢复、锁定、刷新后保留两对象及选中状态通过");
}

export async function exportScene(page, format) {
    assert.match(await page.url(), /^http:\/\/(localhost|127\.0\.0\.1):(2325|2327)\/3d\/modeling$/);
    const labels = { png: "图片 · PNG", mp4: "环绕视频 · 10 秒 MP4", blend: "Blender 工程" };
    await page.click('loc=role:button[name="导出"]');
    const start = await page.evaluate(() => performance.now());
    await page.click(`text=${labels[format]}`);
    await page.waitForFunction((since) => performance.getEntriesByName(`${location.origin}/api/3d/render`).some((entry) => entry.startTime >= since), start, { timeout: 300000 });
    const result = await page.evaluate(() => {
        const entry = performance.getEntriesByName(`${location.origin}/api/3d/render`).at(-1);
        return { status: entry.responseStatus, bytes: entry.decodedBodySize };
    });
    assert.equal(result.status, 200);
    assert.ok(result.bytes > 0);
    console.log({ format, ...result });
}
