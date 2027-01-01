// E2E for canvas "摆姿势" (3D Poser iframe). Idempotent: creates its own canvas project,
// mocks image task API (no model spend), deletes the project at the end.
// Run: node web/tests/pose-studio.e2e.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const loadPlaywright = () => {
    try { return createRequire(import.meta.url)("playwright"); } catch { return createRequire("C:/Users/onlinecheck/npm-global/node_modules/playwright/package.json")("playwright"); }
};
const { chromium } = loadPlaywright();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const env = Object.fromEntries(fs.readFileSync(root + "/.env", "utf8").split(/\r?\n/).filter((line) => line.includes("=")).map((line) => {
    const index = line.indexOf("=");
    return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
}));
const base = process.env.E2E_BASE_URL || "http://127.0.0.1:2325";
const outDir = root + "/.ego-tmp/pose-studio-e2e";
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
const page = await context.newPage();
const pageErrors = [];
const consoleErrors = [];
const taskRequests = [];
const projectId = `PoseE2E_${Date.now()}`;
let created = false;

page.on("pageerror", (error) => pageErrors.push(String(error?.message || error)));
page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 300)); });

async function api(path, options = {}) {
    return page.evaluate(async ({ path, options }) => {
        const token = JSON.parse(localStorage.getItem("infinite-canvas-auth-token-v1") || "{}").state?.token || "";
        const response = await fetch(path, { ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(options.headers || {}) } });
        return { status: response.status, body: await response.json().catch(() => null) };
    }, { path, options });
}

async function readProject() {
    return page.evaluate(async (id) => {
        const token = JSON.parse(localStorage.getItem("infinite-canvas-auth-token-v1") || "{}").state?.token || "";
        const response = await fetch("/api/v1/canvas/projects", { headers: { Authorization: `Bearer ${token}` } });
        const json = await response.json();
        const item = (json.data || []).find((entry) => entry.id === id);
        if (!item) return null;
        let data = item.data ?? item.project_data ?? item.projectData ?? item;
        if (typeof data === "string") { try { data = JSON.parse(data); } catch { /* keep raw */ } }
        return { nodes: (data?.nodes || []).map((node) => ({ title: node.title, status: node.metadata?.status, feature: node.metadata?.feature, prompt: node.metadata?.prompt, references: node.metadata?.references, hasDataImage: JSON.stringify(node.metadata || {}).includes("data:image") })) };
    }, projectId);
}

async function waitForPoseFrame() {
    await page.waitForSelector('iframe[title="摆姿势"]', { timeout: 30000 });
    let frame = null;
    for (let attempt = 0; attempt < 100 && !frame; attempt += 1) {
        frame = page.frames().find((candidate) => candidate.url().includes("/poser3d_ui/index.html"));
        if (!frame) await page.waitForTimeout(200);
    }
    assert.ok(frame, "pose iframe should load /poser3d_ui/index.html");
    await frame.waitForFunction(() => Boolean(window.Poser3DSceneMetadata) && Boolean(document.querySelector("canvas")), null, { timeout: 30000 });
    await frame.waitForFunction(() => {
        try {
            const meta = window.Poser3DSceneMetadata.build("canvas", { includePortableAssets: false });
            return Array.isArray(meta?.objects) && meta.objects.length > 0;
        } catch { return false; }
    }, null, { timeout: 30000 });
    return frame;
}

async function readScene(frame) {
    return frame.evaluate(() => {
        const round = (value) => Math.round(Number(value) * 1000) / 1000;
        const meta = window.Poser3DSceneMetadata.build("canvas", { includePortableAssets: false });
        const fingerprint = JSON.stringify((meta.objects || []).map((object) => ({
            id: object.object_id,
            bbox: object.spatial?.world_bbox ? ["min", "max"].map((key) => (object.spatial.world_bbox[key] || []).map(round)) : null,
            facing: round(object.facing_degrees || 0),
        })));
        return { objects: meta.objects?.length || 0, fingerprint };
    });
}

try {
    await page.goto(base + "/login", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("input[type='password']", { timeout: 30000 });
    const inputs = page.locator("input:visible");
    let filledUser = false;
    for (let index = 0; index < (await inputs.count()); index += 1) {
        if (!filledUser && (await inputs.nth(index).getAttribute("type")) !== "password") {
            await inputs.nth(index).fill(env.ADMIN_USERNAME || "admin");
            filledUser = true;
        }
    }
    await page.locator("input[type='password']").fill(env.ADMIN_PASSWORD || "");
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 30000 });

    const now = new Date().toISOString();
    const create = await api("/api/v1/canvas/projects", {
        method: "POST",
        body: JSON.stringify({
            baseUpdatedAt: "",
            data: {
                id: projectId, title: "摆姿势 E2E", createdAt: now, updatedAt: now,
                nodes: [], connections: [], chatSessions: [], activeChatId: null,
                viewport: { x: 0, y: 0, k: 1 }, backgroundMode: "dots", showImageInfo: false,
            },
        }),
    });
    assert.equal(create.status, 200, "create project HTTP 200");
    assert.equal(create.body?.code, 0, "create project code 0: " + JSON.stringify(create.body)?.slice(0, 200));
    created = true;

    await page.route("**/api/v1/canvas/image-tasks**", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() !== "POST" || url.pathname !== "/api/v1/canvas/image-tasks") return route.continue();
        const buffer = request.postDataBuffer() || Buffer.alloc(0);
        taskRequests.push({ contentType: request.headers()["content-type"] || "", text: buffer.toString("utf8"), bytes: buffer.length });
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                code: 0, msg: "",
                data: { id: `pose-mock-${taskRequests.length}`, status: "completed", progress: 100, image_url: "/guide-front.webp", image_urls: ["/guide-front.webp"], mimeType: "image/webp", width: 460, height: 460 },
            }),
        });
    });

    await page.goto(base + "/canvas/" + projectId, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="摆姿势"]', { timeout: 30000 });
    await page.waitForTimeout(1200);

    await page.click('button[aria-label="摆姿势"]');
    let frame = await waitForPoseFrame();
    const adapter = await frame.evaluate(() => ({
        capture: typeof window.Poser3DControlPasses?.capture === "function" ? window.Poser3DControlPasses.capture({}) : "missing",
        generateHidden: getComputedStyle(document.querySelector("#btn-generate")).display === "none",
        popoutHidden: getComputedStyle(document.querySelector("#btn-popout-window")).display === "none",
        logo: document.querySelector(".brand-chip .logo")?.textContent?.trim(),
        quickstartActive: Boolean(document.querySelector("#quickstart-overlay")?.classList.contains("active")),
        quickstartSeen: localStorage.getItem("poser3d_quickstart_seen_v1"),
    }));
    assert.equal(adapter.capture, null, "control-pass capture disabled for route A");
    assert.equal(adapter.generateHidden, true, "ComfyUI generate button hidden");
    assert.equal(adapter.popoutHidden, true, "popout button hidden");
    assert.equal(adapter.logo, "摆姿势", "brand title replaced");
    assert.equal(adapter.quickstartActive, false, "quickstart overlay stays closed");
    assert.equal(adapter.quickstartSeen, "1", "quickstart marked seen");

    const beforeScene = await readScene(frame);
    assert.ok(beforeScene.objects >= 1, "default character loaded from /poser3d_assets");
    const box = await page.locator('iframe[title="摆姿势"]').boundingBox();
    assert.ok(box && box.width > 600 && box.height > 400, "iframe has usable size");
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.45);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5 + 90, box.y + box.height * 0.45 + 25, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(900);
    const movedScene = await readScene(frame);
    assert.notEqual(movedScene.fingerprint, beforeScene.fingerprint, "dragging changes pose scene");
    await page.screenshot({ path: outDir + "/01-pose-studio-open.png" });

    await page.fill('input[placeholder="描述人物、服装或场景（可留空）"]', "一位穿白色连衣裙的女生站在窗边");
    await page.evaluate(() => {
        const button = [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === "生成图片");
        button.click();
        button.click();
    });
    await page.waitForFunction(() => !document.querySelector('iframe[title="摆姿势"]'), null, { timeout: 30000 });
    await page.waitForTimeout(800);
    assert.equal(taskRequests.length, 1, "double click submits exactly one image task");
    const requestText = taskRequests[0].text;
    assert.ok(requestText.includes("以图1为姿势、机位与构图参考"), "prompt template sent");
    assert.ok(requestText.includes("一位穿白色连衣裙的女生站在窗边"), "user prompt sent");
    assert.ok(requestText.includes("pose-reference.png"), "pose render attached as reference image");
    assert.ok(taskRequests[0].bytes > 20000, "reference image has real bytes");
    await page.waitForTimeout(1500);
    const afterFirst = await readProject();
    assert.ok(afterFirst, "project still readable");
    const firstPoseNodes = afterFirst.nodes.filter((node) => node.title === "摆姿势");
    assert.equal(firstPoseNodes.length, 1, "one pose node created after first generation");
    assert.equal(firstPoseNodes[0].status, "success", "pose node completed");
    assert.equal(firstPoseNodes[0].feature, "摆姿势", "pose node carries feature");
    assert.equal(firstPoseNodes[0].references?.length, 1, "pose reference saved in node metadata");
    assert.ok(!String(firstPoseNodes[0].references[0]).startsWith("data:"), "reference saved as storage key, not base64");
    assert.equal(firstPoseNodes[0].hasDataImage, false, "node metadata keeps no base64 image");
    assert.ok(firstPoseNodes[0].prompt.includes("一位穿白色连衣裙的女生站在窗边"), "node prompt keeps user text");
    await page.screenshot({ path: outDir + "/02-generated-node.png" });

    await page.click('button[aria-label="摆姿势"]');
    frame = await waitForPoseFrame();
    await frame.waitForFunction((expected) => {
        try {
            const round = (value) => Math.round(Number(value) * 1000) / 1000;
            const meta = window.Poser3DSceneMetadata.build("canvas", { includePortableAssets: false });
            const fingerprint = JSON.stringify((meta.objects || []).map((object) => ({
                id: object.object_id,
                bbox: object.spatial?.world_bbox ? ["min", "max"].map((key) => (object.spatial.world_bbox[key] || []).map(round)) : null,
                facing: round(object.facing_degrees || 0),
            })));
            return fingerprint === expected;
        } catch { return false; }
    }, movedScene.fingerprint, { timeout: 15000 });
    const restoredScene = await readScene(frame);
    assert.equal(restoredScene.fingerprint, movedScene.fingerprint, "reopened modal restores saved scene");

    await page.fill('input[placeholder="描述人物、服装或场景（可留空）"]', "");
    await page.click('button:has-text("生成图片")');
    await page.waitForFunction(() => !document.querySelector('iframe[title="摆姿势"]'), null, { timeout: 30000 });
    await page.waitForTimeout(1800);
    assert.equal(taskRequests.length, 2, "second generation adds one more task");
    assert.ok(taskRequests[1].text.includes("人物外观、服装与场景请自然补全"), "empty prompt uses fallback wording");
    const afterSecond = await readProject();
    const secondPoseNodes = afterSecond.nodes.filter((node) => node.title === "摆姿势");
    assert.equal(secondPoseNodes.length, 2, "second generation adds exactly one node");
    assert.ok(secondPoseNodes.every((node) => node.status === "success"), "both pose nodes succeeded");
    assert.ok(page.frames().every((candidate) => !candidate.url().includes("/poser3d_ui/index.html")), "iframe removed after close");

    assert.deepEqual(pageErrors, [], "no page errors");
    assert.deepEqual(consoleErrors.filter((text) => !text.includes("favicon")), [], "no console errors");
    console.log(JSON.stringify({ ok: true, projectId, adapter, requests: taskRequests.length, nodes: secondPoseNodes.length, pageErrors, consoleErrors }, null, 2));
} catch (error) {
    await page.screenshot({ path: outDir + "/error.png" }).catch(() => undefined);
    console.error("E2E FAILED:", error);
    console.error("taskRequests:", taskRequests.length, taskRequests.map((item) => ({ type: item.contentType, bytes: item.bytes })));
    console.error("pageErrors:", pageErrors.slice(0, 8));
    console.error("consoleErrors:", consoleErrors.slice(0, 8));
    process.exitCode = 1;
} finally {
    if (created) {
        try {
            const deleted = await api("/api/v1/canvas/projects/delete", { method: "POST", body: JSON.stringify({ ids: [projectId] }) });
            console.log("cleanup:", deleted.status, deleted.body?.code);
            const leftover = deleted.status === 200 && deleted.body?.code === 0 ? await page.evaluate(async (id) => {
                const token = JSON.parse(localStorage.getItem("infinite-canvas-auth-token-v1") || "{}").state?.token || "";
                const response = await fetch("/api/v1/canvas/projects", { headers: { Authorization: `Bearer ${token}` } });
                const json = await response.json();
                return (json.data || []).some((entry) => entry.id === id);
            }, projectId).catch(() => true) : true;
            if (leftover) {
                console.error("cleanup left project behind:", projectId);
                process.exitCode = 1;
            }
        } catch (error) {
            console.error("cleanup failed:", error);
            process.exitCode = 1;
        }
    }
    await browser.close();
}
