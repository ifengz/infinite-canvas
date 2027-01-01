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
        return { nodes: (data?.nodes || []).map((node) => ({ title: node.title, status: node.metadata?.status, feature: node.metadata?.feature, prompt: node.metadata?.prompt, references: node.metadata?.references, x: node.position?.x, y: node.position?.y, hasDataImage: JSON.stringify(node.metadata || {}).includes("data:image") })) };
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
    await page.waitForTimeout(1200);
    await Promise.all([
        page.waitForResponse((response) => response.url().includes("/api/auth/login") && response.status() === 200, { timeout: 30000 }),
        page.keyboard.press("Enter"),
    ]);
    await page.waitForFunction(() => Boolean(JSON.parse(localStorage.getItem("infinite-canvas-auth-token-v1") || "{}").state?.token), null, { timeout: 30000 });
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
        simpleUi: document.documentElement.classList.contains("canvas-simple-ui"),
        simplePanelVisible: Boolean(document.querySelector("#canvas-simple-root .cs-panel")) && getComputedStyle(document.querySelector("#canvas-simple-root .cs-panel")).display !== "none",
        proPanelHidden: getComputedStyle(document.querySelector("#scene-panel")).display === "none",
    }));
    assert.equal(adapter.capture, null, "control-pass capture disabled for route A");
    assert.equal(adapter.generateHidden, true, "ComfyUI generate button hidden");
    assert.equal(adapter.popoutHidden, true, "popout button hidden");
    assert.equal(adapter.logo, "摆姿势", "brand title replaced");
    assert.equal(adapter.quickstartActive, false, "quickstart overlay stays closed");
    assert.equal(adapter.quickstartSeen, "1", "quickstart marked seen");
    assert.equal(adapter.simpleUi, true, "Chinese simple UI is default");
    assert.equal(adapter.simplePanelVisible, true, "simple pose panel visible");
    assert.equal(adapter.proPanelHidden, true, "pro scene hierarchy hidden in simple mode");

    // Simple mode keeps only 4 wrist/ankle IK handles visible.
    await frame.waitForFunction(() => {
        const rig = window.SkeletonRig;
        if (!rig?.isIKEnabled?.() || !rig.isActive?.()) return false;
        const bones = rig.captureBoneSnapshot();
        if (!bones.length) return false;
        let root = bones[0].bone;
        while (root.parent) root = root.parent;
        const ik = root.getObjectByName("__IKTargets__");
        return Boolean(ik) && ik.children.filter((c) => c.visible).length === 4;
    }, null, { timeout: 15000 });

    // Chinese one-click preset actually applies upstream pose.
    const initialPresetFp = (await readScene(frame)).fingerprint;
    await frame.click('#cs-pose-grid button[data-pose-key="Seated"]');
    let presetChanged = false;
    for (let i = 0; i < 20 && !presetChanged; i += 1) {
        await page.waitForTimeout(150);
        presetChanged = (await readScene(frame)).fingerprint !== initialPresetFp;
    }
    assert.equal(presetChanged, true, "clicking 坐姿 preset changes pose scene");

    // Move-object mode is respected (not forced back by the 1s interval).
    await frame.click("#cs-move-toggle");
    await page.waitForTimeout(1300);
    assert.equal(await frame.evaluate(() => window.SkeletonRig.isVisible()), false, "移动位置 mode not overridden by interval");
    await frame.click("#cs-move-toggle");
    await page.waitForTimeout(1300);
    assert.equal(await frame.evaluate(() => window.SkeletonRig.isVisible() && window.SkeletonRig.isIKEnabled()), true, "back to pose mode with IK handles");

    // Pro panel toggle round-trip.
    await frame.click("#cs-pro-toggle");
    await page.waitForTimeout(300);
    assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector("#scene-panel")).display !== "none" && getComputedStyle(document.querySelector(".cs-panel")).display === "none"), true, "高级面板 shows upstream panels and hides simple panels");
    await frame.click("#cs-pro-toggle");
    await page.waitForTimeout(300);
    assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector("#scene-panel")).display === "none"), true, "简洁模式 hides upstream panels again");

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
    assert.ok(requestText.includes("以图1为人物姿势参考"), "prompt template sent");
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
    await page.waitForSelector('[data-testid="pose-restore-mask"]', { state: "detached", timeout: 15000 }).catch(() => undefined);
    assert.equal(await page.locator('[data-testid="pose-restore-mask"]').count(), 0, "restore mask removed after restore_complete");

    await page.fill('input[placeholder="描述人物、服装或场景（可留空）"]', "");
    await page.click('button:has-text("生成图片")');
    await page.waitForFunction(() => !document.querySelector('iframe[title="摆姿势"]'), null, { timeout: 30000 });
    await page.waitForTimeout(1800);
    assert.equal(taskRequests.length, 2, "second generation adds one more task");
    assert.ok(taskRequests[1].text.includes("人物外观、服装、场景与镜头请自然补全"), "empty prompt uses fallback wording");
    const afterSecond = await readProject();
    const secondPoseNodes = afterSecond.nodes.filter((node) => node.title === "摆姿势");
    assert.equal(secondPoseNodes.length, 2, "second generation adds exactly one node");
    assert.ok(secondPoseNodes.every((node) => node.status === "success"), "both pose nodes succeeded");
    assert.notEqual(`${secondPoseNodes[0].x},${secondPoseNodes[0].y}`, `${secondPoseNodes[1].x},${secondPoseNodes[1].y}`, "consecutive pose nodes do not stack at same position");
    assert.ok(page.frames().every((candidate) => !candidate.url().includes("/poser3d_ui/index.html")), "iframe removed after close");

    // Fault-injection session: IME Enter(229), flush ok:false and flush timeout must all block paid submission.
    await page.click('button[aria-label="摆姿势"]');
    frame = await waitForPoseFrame();
    await frame.waitForSelector('#cs-pose-grid[data-ready="1"]', { timeout: 20000 });
    await page.waitForTimeout(500);
    const promptInput = page.locator('input[placeholder="描述人物、服装或场景（可留空）"]');
    await promptInput.fill("测试输入法与同步异常");
    await promptInput.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, which: 229, bubbles: true, cancelable: true })));
    await page.waitForTimeout(600);
    assert.equal(taskRequests.length, 2, "IME Enter keyCode 229 does not trigger generation");
    assert.equal(await page.locator('iframe[title="摆姿势"]').count(), 1, "modal stays open on IME Enter");

    // (a) Dirty scene + export throws inside flush -> flush_done ok:false -> reject and block submission.
    await frame.evaluate(() => {
        const proto = HTMLCanvasElement.prototype;
        window.__origToDataURL = proto.toDataURL;
        proto.toDataURL = function (...args) {
            if (window.__failExport) throw new Error("injected export failure");
            return window.__origToDataURL.apply(this, args);
        };
        window.__failExport = true;
        document.querySelector('#cs-pose-grid button[data-pose-key="Running"]')?.click();
    });
    await page.evaluate(() => {
        [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === "生成图片")?.click();
    });
    await page.waitForTimeout(1500);
    assert.equal(taskRequests.length, 2, "flush ok:false blocks image task submission");
    assert.equal(await page.locator('iframe[title="摆姿势"]').count(), 1, "modal stays open when flush fails");
    await frame.evaluate(() => { window.__failExport = false; });

    // (b) Flush never replies -> 2s timeout rejects and blocks stale image submission.
    await page.evaluate(() => {
        window.__origWinPost = window.postMessage;
        window.postMessage = function (data, ...rest) {
            if (data && data.type === "poser3d:flush_done") return undefined;
            return window.__origWinPost.call(this, data, ...rest);
        };
    });
    await page.click('button:has-text("生成图片")');
    await page.waitForTimeout(2600);
    assert.equal(taskRequests.length, 2, "flush timeout blocks stale-pose task submission");
    assert.equal(await page.locator('iframe[title="摆姿势"]').count(), 1, "modal stays open after flush timeout");
    await page.evaluate(() => { window.postMessage = window.__origWinPost; });
    await promptInput.fill("");
    await page.click('button:has-text("生成图片")');
    await page.waitForFunction(() => !document.querySelector('iframe[title="摆姿势"]'), null, { timeout: 30000 });
    await page.waitForTimeout(1800);
    assert.equal(taskRequests.length, 3, "normal generation succeeds after fault recovery");
    const afterThird = await readProject();
    const thirdPoseNodes = afterThird.nodes.filter((node) => node.title === "摆姿势");
    assert.equal(thirdPoseNodes.length, 3, "third pose node created");
    const posKeys = new Set(thirdPoseNodes.map((node) => `${Math.round(node.x)},${Math.round(node.y)}`));
    assert.equal(posKeys.size, 3, "three generated pose nodes occupy three distinct positions");
    // All generated nodes must be inside the visible canvas viewport (not pushed off-screen above).
    const visibleRects = await page.evaluate(() => [...document.querySelectorAll("[data-node-id]")].map((el) => el.getBoundingClientRect().toJSON()).filter((r) => r.width >= 200));
    const overlappingVisible = visibleRects.filter((r) => r.bottom > 60 && r.top < 860 && r.right > 40 && r.left < 1400);
    assert.ok(overlappingVisible.length >= 1, "generated pose nodes are rendered inside visible canvas viewport: " + JSON.stringify(visibleRects));

    // Multi-character prompt includes character-count constraint when 2 characters exist in scene.
    await page.click('button[aria-label="摆姿势"]');
    frame = await waitForPoseFrame();
    await frame.waitForSelector('#cs-pose-grid[data-ready="1"]', { timeout: 20000 });
    await page.click('button:has-text("高级面板")').catch(() => undefined);
    await frame.click("#cs-pro-toggle");
    await frame.waitForSelector("#character-count", { state: "attached", timeout: 10000 });
    await frame.evaluate(() => {
        const sel = document.querySelector("#character-count");
        sel.value = "2";
        sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await frame.waitForFunction(() => {
        const meta = window.Poser3DSceneMetadata.build("canvas", { includePortableAssets: false });
        return meta.objects?.length >= 2;
    }, null, { timeout: 20000 });
    await page.click('button:has-text("生成图片")');
    await page.waitForFunction(() => !document.querySelector('iframe[title="摆姿势"]'), null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    assert.equal(taskRequests.length, 4, "multi-character generation submitted");
    assert.ok(taskRequests[3].text.includes("图1共有2个人物"), "multi-character prompt carries count constraint: " + taskRequests[3].text.slice(0, 300));

    // Reload project in same browser profile: persisted pose nodes and stored images must render visibly.
    const deadlineReload = Date.now() + 15000;
    while (Date.now() < deadlineReload) {
        const latest = await readProject();
        if (latest.nodes.filter((node) => node.title === "摆姿势" && node.status === "success").length === 4) break;
        await page.waitForTimeout(500);
    }
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="摆姿势"]', { timeout: 30000 });
    await page.waitForTimeout(2500);
    const afterReload = await page.evaluate(() => [...document.querySelectorAll("[data-node-id]")].map((el) => {
        const r = el.getBoundingClientRect();
        const img = el.querySelector("img");
        return { w: r.width, top: r.top, bottom: r.bottom, left: r.left, right: r.right, hasLoadedImg: Boolean(img && img.complete && img.naturalWidth > 0), text: (el.innerText || "").slice(0, 40) };
    }));
    const poseReloaded = afterReload.filter((item) => item.w >= 200);
    assert.equal(poseReloaded.length, 4, "4 pose nodes persist after page reload: " + JSON.stringify(afterReload));
    const visibleReloaded = poseReloaded.filter((item) => item.bottom > 60 && item.top < 860 && item.right > 40 && item.left < 1400);
    assert.ok(visibleReloaded.length >= 1, "at least one pose node visible in viewport after reload: " + JSON.stringify(poseReloaded));
    assert.ok(poseReloaded.every((item) => item.hasLoadedImg), "all persisted pose node images load from local storage after reload");

    assert.deepEqual(pageErrors, [], "no page errors");
    assert.deepEqual(consoleErrors.filter((text) => !text.includes("favicon")), [], "no console errors");
    console.log(JSON.stringify({ ok: true, projectId, adapter, requests: taskRequests.length, nodes: thirdPoseNodes.length, pageErrors, consoleErrors }, null, 2));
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
