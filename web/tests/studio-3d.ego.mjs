import assert from "node:assert/strict";

export async function checkDirectorRender(page, outputPath) {
    assert.match(await page.url(), /^http:\/\/(localhost|127\.0\.0\.1):(2325|2327)\/3d$/);
    await page.evaluate(() => {
        const original = window.fetch;
        window.fetch = async (url, options) => {
            if (url !== "/api/3d/render") return original(url, options);
            window.fetch = original;
            const request = JSON.parse(options.body);
            const start = performance.now();
            const results = await Promise.all([original(url, options), original(url, options)]);
            const busy = results.find(response => response.status === 429);
            window.parallelRender = { statuses: results.map(item => item.status), message: await busy?.text(), ms: Math.round(performance.now() - start) };
            const points = Array.from({ length: 18 }, (_, index) => [1.1234567890123456 + index, 2.1234567890123456, 3.1234567890123456]);
            const tube = { name: "架".repeat(77) + "xyz", shape: "tube", points, radius: 0.12, position: [0, 0, 0], material: "metal", color: "#112233" };
            const plan = { product: "test", setting: "room", objects: Array(750).fill(tube), camera: { eye: [0, -2000, 0], target: [0, 0, 0], lens: 50 } };
            const bytes = value => new Blob([JSON.stringify(value)]).size;
            plan.objects[0] = { ...tube, name: "首件" };
            plan.product += "a".repeat(1048576 - bytes(plan));
            const send = () => original(url, { ...options, body: JSON.stringify({ ...request, plan }) });
            const exact = await send();
            const file = await exact.blob();
            window.boundaryFile = URL.createObjectURL(file);
            window.sizeCheck = { bytes: bytes(plan), status: exact.status, type: file.type, fileSize: file.size };
            plan.product += "a";
            window.sizeCheck.over = (await send()).status;
            return results.find(response => response.ok) ?? results[0];
        };
    });
    const download = page.waitForEvent("download", { timeout: 60000 });
    await page.click('button[aria-label="导出 Blender"]');
    await (await download).path();
    const { parallel, size } = await page.evaluate(() => ({ parallel: window.parallelRender, size: window.sizeCheck }));
    console.log({ parallel, size });
    assert.deepEqual(parallel.statuses.sort(), [200, 429]);
    assert.equal(size.bytes, 1048576);
    assert.equal(size.status, 200);
    assert.equal(size.type, "application/octet-stream");
    assert.ok(size.fileSize > 0);
    assert.equal(size.over, 400);
    const url = await page.evaluate(() => window.boundaryFile);
    try {
        const response = await page.fetch(url, { saveAs: outputPath });
        assert.equal(response.status, 200);
    } finally {
        await page.evaluate(() => URL.revokeObjectURL(window.boundaryFile));
    }
}

export async function checkDirectorDraft(page, second) {
    const url = await page.url();
    assert.match(url, /^http:\/\/(localhost|127\.0\.0\.1):(2325|2327)\/3d$/);
    const scope = 'select[aria-label="编辑范围"]';
    const input = 'textarea[aria-label="商品场景提示词"]';
    const saved = current => current.waitForFunction(() => document.body.textContent.includes("已保存至本机"));
    const state = current => current.evaluate(({ scope, input }) => [document.querySelector(scope).value, document.querySelector(input).value], { scope, input });
    assert.deepEqual(await state(page), ["", ""], "需要无选区且提示词为空的开发草稿");
    await page.selectOption(scope, "0");
    await saved(page);
    await page.evaluate(() => {
        window.draftWrites = 0;
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
            if (this.name === "director_drafts") window.draftWrites++;
            return put.apply(this, args);
        };
    });
    const prompt = "steel finish";
    await page.focus(input);
    await page.keyboard.type(prompt);
    await saved(page);
    const writes = await page.evaluate(() => window.draftWrites);
    assert.equal(writes, 1);
    await page.reload();
    await page.waitForSelector(scope);
    assert.deepEqual(await state(page), ["0", prompt]);
    await second.goto(url);
    await second.waitForFunction(() => document.body.innerText.includes("其他标签页编辑"));
    assert.equal(await second.evaluate(selector => !!document.querySelector(selector), input), false);
    await page.fill(input, "steel finish v2");
    await saved(page);
    await page.goto(new URL("/", url).href);
    await second.waitForSelector(scope);
    assert.deepEqual(await state(second), ["0", "steel finish v2"]);
    await second.fill(input, "");
    await second.selectOption(scope, { index: 0 });
    await saved(second);
    assert.deepEqual(await state(second), ["", ""]);
    console.log({ writes, characters: prompt.length, reloadPart: 0, handoff: "v2" });
}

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
