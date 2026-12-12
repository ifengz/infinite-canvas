import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { zipSync, strToU8 } = require("fflate");
const source = "[data-node-id=product]";
const output = "[data-node-id]:not([data-node-id=product])";
const editor = "[data-canvas-agent-panel] [role=textbox][contenteditable=true]";

async function openFixture(page, dir) {
    assert.match(await page.url(), /^http:\/\/(localhost|127\.0\.0\.1):\d+\/canvas$/);
    const title = `设计师回归 ${Date.now()}`;
    const content = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 128;
        const context = canvas.getContext("2d");
        context.fillStyle = "#cc4400";
        context.fillRect(16, 16, 96, 96);
        return canvas.toDataURL();
    });
    const node = { id: "product", title: "产品图", type: "image", position: { x: 160, y: 180 }, width: 165, height: 165, metadata: { content } };
    const project = { title, nodes: [node], connections: [], agentPanel: { open: false, width: 380 } };
    const file = join(dir, "fixture.zip");
    await writeFile(file, zipSync({ "projects.json": strToU8(JSON.stringify({ projects: [{ project, files: [] }] })) }));
    const chooser = page.waitForFileChooser();
    await page.click("text=导入画布");
    await (await chooser).setFiles(file);
    await page.waitForSelector(`text=${title}`);
    await page.click(`text=${title}`);
    await page.waitForSelector(source, { timeout: 60000 });
    console.log({ title, dir });
}

async function installModelFixture(page) {
    await page.evaluate(() => {
        const descriptor = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, "responseText");
        Object.defineProperty(XMLHttpRequest.prototype, "responseText", { ...descriptor, get() {
            const value = descriptor.get.call(this);
            if (!this.responseURL.endsWith("/api/settings") || this.readyState !== 4 || !value) return value;
            const result = JSON.parse(value);
            const model = "gpt-4o-e2e";
            result.data.modelChannel = { allowCustomChannel: false, allowUserRemoteChannel: true, defaultTextModel: model, availableModels: [model], channels: [{ id: "e2e", protocol: "openai", name: "测试替身", models: [model] }] };
            return JSON.stringify(result);
        }});
        const original = window.fetch;
        window.designerRuns = [];
        window.fetch = async (url, options) => {
            if (!/\/chat\/completions|\/responses|:generateContent/.test(String(url))) return original(url, options);
            const input = JSON.parse(options.body);
            const content = input.messages.at(-1).content;
            const images = Array.isArray(content) ? content.filter(item => item.type === "image_url") : [];
            const pixels = await Promise.all(images.map(async item => {
                const image = new Image();
                image.src = item.image_url.url;
                await image.decode();
                const canvas = document.createElement("canvas");
                canvas.width = image.width;
                canvas.height = image.height;
                const context = canvas.getContext("2d");
                context.drawImage(image, 0, 0);
                return [image.width, image.height, ...context.getImageData(image.width / 2, image.height / 2, 1, 1).data];
            }));
            const review = input.messages[0].content.includes("只读的创作复盘助手");
            const run = window.designerRuns.push({ review, pixels });
            if (run === 1 && input.tools.some(tool => tool.function.name === "layout_image")) {
                const args = { nodeId: "product", width: 400, height: 300, background: "#e7e8ed", scale: 0.85, shadowOpacity: 0.3 };
                const tool = { id: "layout", type: "function", function: { name: "layout_image", arguments: JSON.stringify(args) } };
                return Response.json({ choices: [{ message: { role: "assistant", content: "", tool_calls: [tool] }, finish_reason: "tool_calls" }] });
            }
            if (run === 3) await new Promise(resolve => { window.releaseDesigner = resolve; });
            return Response.json({ choices: [{ message: { role: "assistant", content: review ? "# 测试草稿\n分层排版" : `测试完成 ${run}` }, finish_reason: "stop" }] });
        };
        window.dispatchEvent(new Event("focus"));
    });
    await page.waitForFunction(() => document.body.innerText.includes("gpt-4o-e2e"));
}

export async function verifyPsd(dir) {
    const { readPsd, initializeCanvas } = require("ag-psd");
    initializeCanvas(() => { throw new Error("expected raw pixels"); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }));
    const single = readPsd(await readFile(join(dir, "1.psd")), { useImageData: true });
    assert.deepEqual([single.width, single.height, ...single.children.map(layer => layer.name)], [128, 128, "产品图"]);
    const layered = readPsd(await readFile(join(dir, "3.psd")), { useImageData: true });
    assert.deepEqual([layered.width, layered.height], [400, 300]);
    assert.deepEqual(layered.children.map(layer => [layer.name, layer.hidden]), [["底色", false], ["底部柔影", false], ["原图", true]]);
    const center = (150 * 400 + 200) * 4;
    assert.deepEqual([...layered.imageData.data.slice(center, center + 4)], [231, 232, 237, 255]);
    assert.deepEqual([...layered.children[2].imageData.data.slice(center, center + 4)], [204, 68, 0, 255]);
}

export async function checkDesigner(page) {
    const dir = await mkdtemp(join(tmpdir(), "canvas-designer-"));
    await openFixture(page, dir);
    await installModelFixture(page);
    const click = name => page.click(`loc=role:button[name="${name}"]`);
    const menu = async (selector, action) => {
        await page.click(selector, { button: "right" });
        await click(action);
    };
    const handoff = selector => menu(selector, "交给AI设计师");
    const download = async (selector, layers) => {
        await page.click(selector, { button: "right" });
        const pending = page.waitForEvent("download");
        await click(`Photoshop PSD ${layers} 层`);
        const file = join(dir, `${layers}.psd`);
        await (await pending).saveAs(file);
    };
    await download(source, 1);
    await handoff(source);
    await page.waitForSelector(`${editor} img`);
    await page.click(editor);
    await page.keyboard.press("End");
    await page.keyboard.insertText("分层排版");
    await handoff(source);
    await click("Codex");
    await page.waitForSelector('loc=role:button[name="AI设计师"]');
    await handoff(source);
    await page.waitForSelector(`${editor} img`);
    assert.deepEqual(await page.evaluate(selector => {
        const box = document.querySelector(selector);
        return [box.innerText.includes("分层排版"), box.querySelectorAll("img").length];
    }, editor), [true, 1]);
    await page.press(editor, "Enter");
    await page.waitForSelector("text=测试完成 2", { timeout: 60000 });
    await page.click(output);
    await page.click('[aria-label="选中图层 原图"] [aria-label="隐藏图层"]');
    await download(output, 3);
    const expected = [231, 232, 237, 255];
    await page.click("[data-canvas-agent-panel] button:has(.lucide-history)");
    await page.waitForSelector("text=历史记录");
    await handoff(output);
    await page.waitForSelector(`${editor} img`);
    await page.click(editor);
    await page.keyboard.press("End");
    await page.keyboard.insertText("检查可见图层");
    await page.press(editor, "Enter");
    await page.waitForFunction(() => !!window.releaseDesigner);
    await handoff(source);
    await page.waitForSelector("text=当前操作尚未完成");
    await page.evaluate(() => window.releaseDesigner());
    await page.waitForSelector("text=测试完成 3");
    await menu(output, "提炼为 Skill");
    await page.click('input[aria-label="包含 产品图"]');
    await page.click('label:has-text("比较画面变化")');
    await click("提炼 Skill 草稿");
    await page.waitForSelector('loc=role:button[name="保存到我的 Skill"]');
    const runs = await page.evaluate(() => window.designerRuns);
    assert.deepEqual(runs.slice(2), [false, true].map(review => ({ review, pixels: [[400, 300, ...expected]] })));
    console.log(JSON.stringify(runs));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector('.ant-modal')?.offsetWidth);
    await page.screenshot({ path: join(dir, "designer.png") });
    await checkEmptyLayers(page);
}

export async function checkEmptyLayers(page) {
    assert.equal(await page.evaluate(() => window.designerRuns?.length), 4);
    for (const title of ["底部柔影", "底色"]) {
        await page.click(`[aria-label="选中图层 ${title}"] [aria-label="隐藏图层"]`);
    }
    await page.click(output, { button: "right" });
    await page.click('loc=role:button[name="交给AI设计师"]');
    await page.click(editor);
    await page.keyboard.press("End");
    await page.keyboard.insertText("检查空图层");
    await page.press(editor, "Enter");
    await page.waitForSelector("text=没有可见的图层");
    assert.equal(await page.evaluate(() => window.designerRuns.length), 4);
}
