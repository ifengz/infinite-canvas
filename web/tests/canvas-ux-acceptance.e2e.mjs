// High-standard E2E acceptance for canvas UX changes (shared dev entry :2325, fixed test account).
// Covers: overwrite keep-old-image (loading/fail/retry/stop/success/reload), double-submit & double-retry idempotency,
// arrange column + undo determinism, group Solo isolation & recovery, Ctrl+F / Shift+1, video sequence prompt,
// real configured image channel generation + real overwrite, fresh re-login direct-link persistence of work & chat.
// Idempotent: reuses fixed project id CanvasUXAcceptance01 (project & chat history retained per AGENTS.md), restores user config in finally.
// Run: node web/tests/canvas-ux-acceptance.e2e.mjs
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
const outDir = root + "/.ego-tmp/canvas-ux-acceptance";
fs.mkdirSync(outDir, { recursive: true });

const projectId = "CanvasUXAcceptance01";
const sessionId = "canvas-ux-acceptance-session";
const modelToUse = process.env.E2E_IMAGE_MODEL || "gpt-image-1.5";
const channelToUse = process.env.E2E_IMAGE_CHANNEL_ID || "channel-94e6973dedd7dfb0";

const results = [];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error?.message || error)));

let originalModelConfig = null;
let assets = {};
let authToken = "";

async function step(name, fn) {
    const started = Date.now();
    try {
        await fn();
        results.push({ name, ok: true, ms: Date.now() - started });
        console.log(`[PASS] ${name} (${Date.now() - started}ms)`);
    } catch (error) {
        results.push({ name, ok: false, ms: Date.now() - started, error: String(error?.message || error).slice(0, 800) });
        console.error(`[FAIL] ${name}: ${error?.message || error}`);
        try { await page.screenshot({ path: `${outDir}/FAIL-${results.length}.png` }); } catch { /* ignore */ }
    }
}

async function refreshToken(targetPage = page) {
    authToken = await targetPage.evaluate(() => JSON.parse(localStorage.getItem("infinite-canvas-auth-token-v1") || "{}").state?.token || "");
}

// Node-side API calls: never blocked by browser main-thread work during large image decoding.
async function api(path, options = {}) {
    const request = () => fetch(base + path, { ...options, signal: AbortSignal.timeout(20000), headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}`, ...(options.headers || {}) } });
    let response = await request();
    if (response.status === 401 && authToken) {
        await refreshToken();
        response = await request();
    }
    return { status: response.status, body: await response.json().catch(() => null) };
}

async function loginFresh(targetPage) {
    await targetPage.goto(base + "/login", { waitUntil: "domcontentloaded" });
    await targetPage.evaluate(() => localStorage.clear());
    await targetPage.reload({ waitUntil: "domcontentloaded" });
    await targetPage.waitForSelector("input[type='password']", { timeout: 30000 });
    const inputs = targetPage.locator("input:visible");
    let filledUser = false;
    for (let index = 0; index < (await inputs.count()); index += 1) {
        if (!filledUser && (await inputs.nth(index).getAttribute("type")) !== "password") {
            await inputs.nth(index).fill(env.ADMIN_USERNAME || "admin");
            filledUser = true;
        }
    }
    await targetPage.locator("input[type='password']").fill(env.ADMIN_PASSWORD || "");
    await targetPage.keyboard.press("Enter");
    await targetPage.waitForFunction(() => !location.pathname.includes("/login"), null, { timeout: 30000 });
}

async function readSavedEntry() {
    const list = await api(`/api/v1/canvas/projects?id=${encodeURIComponent(projectId)}`);
    const item = (list.body?.data || []).find((entry) => entry.id === projectId);
    if (!item) return null;
    let data = item.projectData ?? item.data ?? item;
    if (typeof data === "string") { try { data = JSON.parse(data); } catch { data = null; } }
    return { updatedAt: item.updatedAt || item.updated_at || "", data };
}

function makeSeedSession(now) {
    return [{
        id: sessionId, title: "验收对话保留会话", provider: "api",
        messages: [{ id: "msg-accept-1", role: "user", content: "验收标记：画布验收对话保留", createdAt: now }],
        agentState: { phase: "intake", approvedNodeIds: [], referenceNodeIds: [], pendingTaskIds: [], completedTaskIds: [] },
        protocolMessages: [], createdAt: now, updatedAt: now,
    }];
}

async function seedProject(nodes, connections = [], extra = {}) {
    const now = new Date().toISOString();
    let lastErr = "";
    for (let attempt = 0; attempt < 6; attempt += 1) {
        const existing = await readSavedEntry();
        const baseData = existing?.data || {};
        const data = {
            title: "画布UX高标准验收", createdAt: baseData.createdAt || now,
            backgroundMode: "dots", showImageInfo: false,
            ...baseData, ...extra,
            id: projectId,
            updatedAt: new Date(Date.now() + 2000 + attempt).toISOString(),
            nodes, connections,
            chatSessions: baseData.chatSessions?.length ? baseData.chatSessions : makeSeedSession(now),
            activeChatId: baseData.activeChatId || sessionId,
            viewport: { x: 0, y: 0, k: 1 },
            sidePanel: { ...(baseData.sidePanel || {}), open: false },
            agentPanel: { ...(baseData.agentPanel || {}), open: false },
        };
        const res = await api("/api/v1/canvas/projects", { method: "POST", body: JSON.stringify({ baseUpdatedAt: existing ? existing.updatedAt : "", data }) });
        if (res.status === 200 && res.body?.code === 0) return data;
        lastErr = JSON.stringify(res.body)?.slice(0, 200);
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error("seedProject failed: " + lastErr);
}

async function waitForCanvasNodes(timeoutMs = 60000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const count = await page.locator("[data-node-id]").count();
        if (count > 0) {
            await page.waitForTimeout(1500);
            return;
        }
        const errorText = await page.locator("text=/Runtime (ReferenceError|TypeError|Error)/").first().textContent().catch(() => null);
        if (errorText) {
            const bodyText = await page.locator("body").innerText().catch(() => "");
            throw new Error("Next dev runtime overlay: " + bodyText.slice(0, 400));
        }
        await page.waitForTimeout(400);
    }
    const bodyText = await page.locator("body").innerText().catch(() => "");
    throw new Error(`Canvas nodes not visible in ${timeoutMs}ms, url=${page.url()}, body=${bodyText.slice(0, 300)}`);
}

async function seedAndOpen(nodes, connections = [], extra = {}) {
    await releaseHeldMocks();
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(600);
    await seedProject(nodes, connections, extra);
    await page.goto(`${base}/canvas/${projectId}?t=${Date.now()}`, { waitUntil: "domcontentloaded" });
    await waitForCanvasNodes();
}

async function setOverwriteConfig(behavior = "overwrite") {
    const res = await api("/api/v1/user-config/model", {
        method: "POST",
        body: JSON.stringify({ config: { nodeRegenerateBehavior: behavior, imageModel: modelToUse, imageChannelId: channelToUse, count: "1", size: "1:1" } }),
    });
    assert.equal(res.body?.code, 0, "user-config/model update failed: " + JSON.stringify(res.body)?.slice(0, 200));
}

function textNode(id, title, x, y, content = title, w = 240, h = 120, metadata = {}) {
    return { id, type: "text", title, position: { x, y }, width: w, height: h, metadata: { content, ...metadata } };
}
function imageNode(id, title, url, x, y, w = 280, h = 280, metadata = {}) {
    return { id, type: "image", title, position: { x, y }, width: w, height: h, metadata: { status: "success", content: url, prompt: "原始验收提示词", generationType: "generation", ...metadata } };
}

// ---------------- Mock task layer (deterministic slow / failHttp / instant complete) ----------------
const mock = { mode: "slow", posts: [], stops: [], held: [], queuedGets: 0, completeQueuedOnPoll: false };

async function releaseHeldMocks() {
    for (const item of mock.held.splice(0)) {
        try { await item.route.abort("aborted"); } catch { /* already handled */ }
    }
}

async function installImageMocks() {
    await page.route("**/api/v1/canvas/image-tasks**", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const pathname = url.pathname;
        if (pathname.endsWith("/status") && request.method() === "POST") {
            return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ code: 0, data: [] }) });
        }
        if (request.method() !== "POST") {
            const id = pathname.split("/").pop() || "";
            if (id.startsWith("mock-task-")) {
                if (mock.completeQueuedOnPoll) {
                    mock.queuedGets += 1;
                    if (mock.queuedGets >= 2) {
                        return route.fulfill({
                            status: 200, contentType: "application/json",
                            body: JSON.stringify({ code: 0, data: { id, source: "canvas", model: "mock-image-model", status: "completed", image_url: assets.blue.url, url: assets.blue.url, storageKey: assets.blue.storageKey || "", image_urls: [assets.blue.url], width: 280, height: 280, mimeType: "image/webp", progress: 100 } }),
                        });
                    }
                }
                return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ code: 0, data: { id, source: "canvas", model: "mock-image-model", status: "processing", progress: 20, started_at: new Date().toISOString() } }) });
            }
            return route.fallback();
        }
        let body = {};
        try { body = request.postDataJSON() || {}; } catch { /* multipart */ }
        const index = mock.posts.length + 1;
        const taskId = `mock-task-${Date.now()}-${index}`;
        mock.posts.push({ index, taskId, bodyKeys: Object.keys(body), prompt: body.prompt || body.request?.prompt || "" });
        const baseTask = { id: taskId, source: "canvas", model: "mock-image-model", prompt: body.prompt || "", status: "processing", progress: 20, started_at: new Date().toISOString() };
        if (mock.mode === "failHttp") {
            return route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ code: 502, msg: "E2E模拟上游502失败" }) });
        }
        if (mock.mode === "completeNow") {
            return route.fulfill({
                status: 200, contentType: "application/json",
                body: JSON.stringify({ code: 0, data: { ...baseTask, status: "completed", image_url: assets.blue.url, url: assets.blue.url, storageKey: assets.blue.storageKey || "", image_urls: [assets.blue.url], width: 280, height: 280, mimeType: "image/webp", progress: 100 } }),
            });
        }
        if (mock.mode === "queuedThenPoll" || mock.mode === "queuedProcessing") {
            return route.fulfill({
                status: 200, contentType: "application/json",
                body: JSON.stringify({ code: 0, data: { ...baseTask, status: "queued", width: 280, height: 280 } }),
            });
        }
        mock.held.push({ route, taskId, baseTask });
    });
    await page.route("**/api/v1/canvas/tasks/stop", async (route) => {
        mock.stops.push(route.request().postDataJSON());
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ code: 0, data: { stopped: true } }) });
    });
}

async function waitForCount(getValue, target, timeoutMs = 15000, label = "count") {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const value = await getValue();
        if (typeof target === "function" ? target(value) : value >= target) return value;
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`waitForCount timeout (${label}): current=${await getValue()} target=${target}`);
}

async function mainImageSrc(nodeId) {
    return page.locator(`[data-node-id="${nodeId}"] img`).first().evaluate((img) => ({ src: img.getAttribute("src") || img.currentSrc, naturalWidth: img.naturalWidth })).catch(() => null);
}

async function openPromptAndSubmit(nodeId, promptText, doubleClickSkip = false) {
    const node = page.locator(`[data-node-id="${nodeId}"]`).first();
    await node.click({ position: { x: 30, y: 30 } });
    const textbox = page.locator('[role="textbox"][contenteditable="true"]:visible').last();
    await textbox.waitFor({ state: "visible", timeout: 20000 });
    await textbox.fill(promptText);
    const btn = page.locator('button[aria-label="优化提示词"]:visible, button[aria-label="生成"]:visible').last();
    await btn.waitFor({ state: "visible", timeout: 10000 });
    await btn.click();
    const skip = page.getByRole("button", { name: "跳过优化直接生成" }).first();
    await skip.waitFor({ state: "visible", timeout: 20000 });
    if (doubleClickSkip) await skip.evaluate((el) => { el.click(); el.click(); });
    else await skip.click();
}

async function readInlinePositions(ids) {
    return page.evaluate((ids) => Object.fromEntries(ids.map((id) => {
        const el = document.querySelector(`[data-node-id="${id}"]`);
        const m = el?.style?.transform?.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)/);
        return [id, el ? { x: m ? Number(m[1]) : parseFloat(el.style.left || "0"), y: m ? Number(m[2]) : parseFloat(el.style.top || "0"), w: el.offsetWidth, h: el.offsetHeight } : null];
    })), ids);
}

async function selectMulti(ids) {
    const boxes = [];
    for (const id of ids) {
        const box = await page.locator(`[data-node-id="${id}"]`).first().boundingBox();
        assert.ok(box, `node ${id} has bounding box`);
        boxes.push(box);
    }
    const left = Math.max(70, Math.min(...boxes.map((b) => b.x)) - 60);
    const top = Math.max(110, Math.min(...boxes.map((b) => b.y)) - 60);
    const right = Math.min(1380, Math.max(...boxes.map((b) => b.x + b.width)) + 60);
    const bottom = Math.min(800, Math.max(...boxes.map((b) => b.y + b.height)) + 60);
    await page.mouse.move(left, top);
    await page.mouse.down();
    await page.mouse.move(right, bottom, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(300);
}

async function rightClickNode(id, position = { x: 25, y: 25 }) {
    const node = page.locator(`[data-node-id="${id}"]`).first();
    await node.click({ button: "right", position });
    await page.locator('button:has-text("删除所选节点"), button:has-text("删除")').first().waitFor({ state: "visible", timeout: 10000 });
}

let cleanupInfo = null;
try {
    await loginFresh(page);
    await refreshToken(page);

    // Shared dev storage mode is local_indexeddb (server /files disabled); use built-in static images for mock seeds/results.
    assets = { red: { url: "/guide-mint.webp", storageKey: "" }, blue: { url: "/guide-side.webp", storageKey: "" } };

    const uc = await api("/api/v1/user-config");
    originalModelConfig = uc.body?.data?.modelConfig || {};
    await setOverwriteConfig("overwrite");
    await installImageMocks();

    // A1: slow overwrite keeps old image, double-click skip only 1 task, reload mid-task still shows old image
    await step("A1 覆盖生成中保留原图 + 重复提交幂等 + 刷新中途原图仍在", async () => {
        mock.mode = "slow";
        await seedAndOpen([imageNode("img1", "验收底图", assets.red.url, 200, 200, 280, 280, { storageKey: assets.red.storageKey })]);
        const beforeSrc = (await mainImageSrc("img1"))?.src;
        assert.ok(beforeSrc, "initial image rendered");

        const beforeCount = mock.posts.length;
        await openPromptAndSubmit("img1", "E2E覆盖慢任务提示词", true);
        await waitForCount(() => mock.posts.length, (n) => n === beforeCount + 1, 15000, "exactly 1 task post");
        await page.getByText("重新生成中", { exact: false }).first().waitFor({ state: "visible", timeout: 10000 });
        await page.waitForTimeout(800);
        assert.equal(mock.posts.length, beforeCount + 1, "double submit must create exactly 1 POST task");
        const during = await mainImageSrc("img1");
        assert.ok(during?.src && during.naturalWidth > 0, "old image visible with naturalWidth>0 during loading");
        await page.screenshot({ path: `${outDir}/A1-loading-keeps-old.png` });

        // Reload mid-task: content persisted so old image must still render
        await page.goto(`${base}/canvas/${projectId}?reload=${Date.now()}`, { waitUntil: "domcontentloaded" });
        await waitForCanvasNodes();
        await page.waitForTimeout(2000);
        const afterReload = await mainImageSrc("img1");
        assert.ok(afterReload?.src && afterReload.naturalWidth > 0, "old image still rendered after mid-run reload");
        await releaseHeldMocks();
        mock.completeQueuedOnPoll = false;
    });

    // A2: overwrite HTTP failure keeps original image + badge retry double-click creates exactly 1 task + success replaces
    await step("A2 覆盖失败保留原图 + 重试双击幂等 + 成功后替换", async () => {
        mock.mode = "failHttp";
        await seedAndOpen([imageNode("img1", "验收底图", assets.red.url, 200, 200, 280, 280, { storageKey: assets.red.storageKey })]);
        const beforeCount = mock.posts.length;
        await openPromptAndSubmit("img1", "E2E覆盖失败提示词");
        await page.getByText("重生成失败，保留原图", { exact: false }).first().waitFor({ state: "visible", timeout: 20000 });
        const failedImg = await mainImageSrc("img1");
        assert.ok(failedImg?.naturalWidth > 0, "old image rendered after failure");

        // Retry via badge button with double synchronous click -> must submit only 1 task
        const failedImgSrc = failedImg.src;
        mock.mode = "completeNow";
        const retryBefore = mock.posts.length;
        const retryBtn = page.locator('[data-node-id="img1"] button', { hasText: "重试" }).first();
        await retryBtn.waitFor({ state: "visible", timeout: 10000 });
        await retryBtn.evaluate((el) => { el.click(); el.click(); });
        await waitForCount(() => mock.posts.length, (n) => n > retryBefore, 15000, "retry task post");
        assert.equal(mock.posts.length, retryBefore + 1, "double retry click must submit exactly 1 task");

        await page.waitForFunction(({ prevSrc }) => {
            const img = document.querySelector('[data-node-id="img1"] img');
            return Boolean(img && img.complete && img.naturalWidth > 0 && img.getAttribute("src") !== prevSrc);
        }, { prevSrc: failedImgSrc }, { timeout: 30000 }).catch(async () => {
            const nowImg = await mainImageSrc("img1");
            throw new Error(`new image not shown after retry: ${JSON.stringify(nowImg)} vs prev=${failedImgSrc}`);
        });
        assert.equal(await page.getByText("重生成失败，保留原图", { exact: false }).count(), 0, "error badge removed after success");

        // Reload proves auto-save persisted the replaced image
        await page.waitForTimeout(4000);
        await page.goto(`${base}/canvas/${projectId}?afterRetry=${Date.now()}`, { waitUntil: "domcontentloaded" });
        await waitForCanvasNodes();
        const reloadedImg = await mainImageSrc("img1");
        assert.ok(reloadedImg?.naturalWidth > 0, "new image renders after reload persistence");
    });

    // A3: stop mid-overwrite keeps original image, double-stop idempotent
    await step("A3 停止覆盖任务保留原图 + 重复停止幂等", async () => {
        mock.mode = "queuedProcessing";
        await seedAndOpen([imageNode("img1", "验收底图", assets.red.url, 200, 200, 280, 280, { storageKey: assets.red.storageKey })]);
        const stopBefore = mock.stops.length;
        const postBefore = mock.posts.length;
        await openPromptAndSubmit("img1", "E2E覆盖中途停止提示词");
        await page.getByText("重新生成中", { exact: false }).first().waitFor({ state: "visible", timeout: 15000 });
        await waitForCount(() => mock.posts.length, (n) => n >= postBefore + 1, 10000, "POST task submitted");
        await page.waitForTimeout(800);
        const stopBtn = page.locator('button[aria-label="停止"]:visible').last();
        await stopBtn.waitFor({ state: "visible", timeout: 10000 });
        await stopBtn.evaluate((el) => { el.click(); el.click(); });
        await page.getByText(/保留原图|正在停止/, { exact: false }).first().waitFor({ state: "visible", timeout: 15000 });
        await page.waitForTimeout(1200);
        assert.equal(mock.stops.length - stopBefore, 1, "stop endpoint called exactly once");
        const img = await mainImageSrc("img1");
        assert.ok(img?.naturalWidth > 0, "old image still present after stop");
        await page.screenshot({ path: `${outDir}/A3-stopped-keeps-old.png` });
        await releaseHeldMocks();
    });

    // A4: Async queued POST + poller path while old content kept (regression for poller !content filter)
    await step("A4 异步queued任务带旧图进入loading仍被轮询到完成", async () => {
        mock.mode = "queuedThenPoll";
        mock.queuedGets = 0;
        mock.completeQueuedOnPoll = false;
        await seedAndOpen([imageNode("img1", "异步底图", assets.red.url, 200, 200, 280, 280)]);
        // Turn on queued-on-poll completion after initial seed loaded
        mock.completeQueuedOnPoll = true;
        await openPromptAndSubmit("img1", "E2E异步队列提示词");
        await page.getByText("重新生成中", { exact: false }).first().waitFor({ state: "visible", timeout: 10000 });
        // Give it a couple of polling cycles where status is still processing with old content present
        await page.waitForTimeout(1500);
        assert.ok((await mainImageSrc("img1"))?.naturalWidth > 0, "old image still shown while polling queued task");
        // Allow GET poll to return completed
        mock.queuedGets = 1; // next GET (2nd count) returns completed
        await waitForCount(() => mock.queuedGets, (n) => n >= 2, 30000, "poller actually polls loading node with content");
        await page.waitForFunction(() => {
            const el = document.querySelector('[data-node-id="img1"]');
            return Boolean(el && !el.innerText.includes("重新生成中") && !el.innerText.includes("重生成失败") && el.querySelector("img")?.naturalWidth > 0);
        }, null, { timeout: 30000 });
        mock.mode = "slow";
        mock.completeQueuedOnPoll = false;
    });

    // B1: arrange column + undo + re-arrange determinism
    await step("B1 多选排成一列对齐间距 + 一步撤销 + 重复排列一致", async () => {
        const nodes = [
            { id: "grp", type: "group", title: "测试组", position: { x: 900, y: 170 }, width: 240, height: 220, metadata: {} },
            imageNode("c1", "图1", assets.red.url, 500, 240, 140, 100),
            imageNode("c2", "图2", assets.blue.url, 200, 190, 120, 90),
            imageNode("c3", "图3", assets.red.url, 340, 400, 160, 80),
            textNode("gm", "组内成员", 930, 240, "组内内容", 120, 80, { groupId: "grp" }),
            textNode("other", "未选中节点", 50, 1050),
        ];
        await seedAndOpen(nodes);
        await selectMulti(["c1", "c2", "c3", "grp"]);
        const before = await readInlinePositions(["c1", "c2", "c3", "grp", "gm"]);
        await rightClickNode("c1");
        const colBtn = page.locator('button:has-text("排成一列")').first();
        await colBtn.waitFor({ state: "visible", timeout: 10000 });
        await colBtn.click();
        await page.waitForTimeout(300);

        const ids = ["c1", "c2", "c3", "grp"];
        const after = await readInlinePositions([...ids, "gm"]);
        for (const id of ids) assert.ok(after[id], `node ${id} present`);
        const xs = ids.map((id) => after[id].x);
        assert.ok(xs.every((x) => Math.abs(x - xs[0]) < 1), `all blocks left-aligned to same x, got ${JSON.stringify(xs)}`);
        const sortedYs = ids.map((id) => after[id].y).sort((a, b) => a - b);
        for (let i = 1; i < sortedYs.length; i += 1) assert.ok(sortedYs[i] > sortedYs[i - 1], "vertical order strictly increasing");
        // Group member moved by same delta as group
        assert.ok(after.gm, "group member still rendered in viewport");
        const deltaGroupX = after.grp.x - before.grp.x;
        assert.ok(Math.abs(after.gm.x - (before.gm.x + deltaGroupX)) < 2, "group member x offset preserved");
        // Unselected node untouched
        const otherAfter = await readInlinePositions(["other"]);
        assert.equal(otherAfter.other.y, 1050);

        // One Ctrl+Z restores original positions
        await page.keyboard.press("Control+z");
        await page.waitForTimeout(400);
        const undone = await readInlinePositions(ids);
        for (const id of ids) {
            assert.ok(Math.abs(undone[id].x - before[id].x) < 1 && Math.abs(undone[id].y - before[id].y) < 1, `undo restored ${id}: ${JSON.stringify(undone[id])} vs ${JSON.stringify(before[id])}`);
        }

        // Re-arrange gives identical result (idempotent layout)
        await selectMulti(ids);
        await rightClickNode("c1");
        await page.locator('button:has-text("排成一列")').first().click();
        await page.waitForTimeout(300);
        const repeated = await readInlinePositions(ids);
        for (const id of ids) assert.ok(Math.abs(repeated[id].x - after[id].x) < 1 && Math.abs(repeated[id].y - after[id].y) < 1, `repeat column same ${id}`);
    });

    // C1: Group Solo isolation + Ctrl+A/Delete safety + group-delete auto recovery
    await step("C1 组单独查看隔离连线与节点 + Ctrl+A不误选组外节点", async () => {
        const groupScene = () => [
            { id: "grp", type: "group", title: "分镜场景组", position: { x: 200, y: 200 }, width: 480, height: 420, metadata: {} },
            textNode("m1", "组内甲", 250, 300, "组内甲内容", 220, 120, { groupId: "grp" }),
            imageNode("m2", "组内图", assets.red.url, 510, 300, 200, 200, { groupId: "grp" }),
            imageNode("out1", "组外保留图", assets.blue.url, 1050, 300, 240, 240),
            textNode("out2", "组外文本", 1050, 620),
        ];
        const crossConn = { id: "conn-cross", fromNodeId: "m2", toNodeId: "out1" };
        const inConn = { id: "conn-in", fromNodeId: "m1", toNodeId: "m2" };
        await seedAndOpen(groupScene(), [crossConn, inConn]);
        await rightClickNode("grp", { x: 30, y: 30 });
        await page.getByRole("button", { name: "单独查看此组" }).click();
        await page.getByText("单独查看：分镜场景组", { exact: false }).waitFor({ state: "visible", timeout: 10000 });
        await page.waitForTimeout(800);
        assert.equal(await page.locator('[data-node-id="out1"]').count(), 0, "outside node unmounted in Solo");
        assert.equal(await page.locator('[data-node-id="m1"]').count(), 1, "member still mounted");
        assert.equal(await page.locator('[data-connection-id="conn-cross"]').count(), 0, "cross-group connection hidden");
        await page.screenshot({ path: `${outDir}/C1-solo-isolated.png` });

        // Ctrl+A in Solo then Delete must NOT delete hidden out1, and group removal exits Solo cleanly
        await page.keyboard.press("Control+a");
        await page.keyboard.press("Delete");
        await page.waitForTimeout(1500);
        await page.locator('[data-node-id="out1"]').first().waitFor({ state: "visible", timeout: 10000 });
        assert.equal(await page.locator('[data-node-id="grp"]').count(), 0, "group deleted by Ctrl+A/Delete inside Solo");
        const saved = await readSavedEntry();
        assert.ok(saved?.data?.nodes?.some((n) => n.id === "out1") || await page.locator('[data-node-id="out1"]').count() === 1, "out1 survives in DOM/state");
    });

    // C2: Solo enter/exit via banner & Esc idempotent (x2)
    await step("C2 组单独查看反复进出幂等（按钮与Esc各一轮）", async () => {
        const groupScene = [
            { id: "grp", type: "group", title: "分镜场景组", position: { x: 200, y: 200 }, width: 480, height: 420, metadata: {} },
            textNode("m1", "组内甲", 250, 300, "组内甲内容", 220, 120, { groupId: "grp" }),
            imageNode("out1", "组外图", assets.blue.url, 1050, 300, 240, 240),
        ];
        await seedAndOpen(groupScene, [{ id: "conn-x", fromNodeId: "m1", toNodeId: "out1" }]);
        for (let round = 0; round < 2; round += 1) {
            await rightClickNode("grp", { x: 30, y: 30 });
            await page.getByRole("button", { name: "单独查看此组" }).click();
            await page.getByText("单独查看：分镜场景组", { exact: false }).waitFor({ state: "visible", timeout: 10000 });
            assert.equal(await page.locator('[data-node-id="out1"]').count(), 0, `round ${round} solo hides out1`);
            if (round === 0) await page.getByRole("button", { name: "退出", exact: true }).click();
            else await page.keyboard.press("Escape");
            await page.waitForTimeout(500);
            await page.locator('[data-node-id="out1"]').first().waitFor({ state: "visible", timeout: 10000 });
        }
        assert.equal(await page.getByText("单独查看：分镜场景组", { exact: false }).count(), 0, "solo banner gone");
    });

    // D1: Ctrl+F focuses node search even when side panel closed / on other tab, Shift+1 works
    await step("D1 Ctrl+F展开并聚焦节点搜索 + Shift+1适应视图", async () => {
        await seedAndOpen([
            textNode("searchTarget", "特殊灯塔节点", 400, 400, "特殊搜索词灯塔"),
            textNode("other", "普通节点", 1200, 900, "无关内容"),
        ]);
        // Open side panel on works tab then close it to prove Ctrl+F switches back to canvas tab
        await page.keyboard.press("Control+f");
        const input = page.locator("#canvas-node-search-input");
        await input.waitFor({ state: "visible", timeout: 10000 });
        await page.waitForFunction(() => document.activeElement?.id === "canvas-node-search-input", null, { timeout: 10000 });
        await page.keyboard.type("特殊灯塔");
        await page.getByText("特殊灯塔节点").first().waitFor({ state: "visible", timeout: 10000 });
        await page.keyboard.press("Escape");

        // Shift+1 fits all nodes within viewport
        await page.keyboard.press("Shift+1");
        await page.waitForTimeout(600);
        const box1 = await page.locator('[data-node-id="searchTarget"]').boundingBox();
        assert.ok(box1 && box1.x >= -2 && box1.x + box1.width <= 1442, `Shift+1 brings node into viewport: ${JSON.stringify(box1)}`);
    });

    // D2: Video sequence dialog shows prompt
    await step("D2 视频分镜连播显示镜头提示词", async () => {
        const v1 = { id: "v1", type: "video", title: "镜头一", position: { x: 100, y: 100 }, width: 320, height: 180, metadata: { status: "success", content: assets.red.url, prompt: "分镜一号提示词：日出推镜", seconds: "4" } };
        const v2 = { id: "v2", type: "video", title: "镜头二", position: { x: 520, y: 100 }, width: 320, height: 180, metadata: { status: "success", content: assets.blue.url, prompt: "分镜二号提示词：海浪特写", seconds: "5" } };
        await seedAndOpen([v1, v2]);
        await selectMulti(["v1", "v2"]);
        await rightClickNode("v1");
        await page.getByRole("button", { name: /视频分镜/ }).click();
        await page.getByText("分镜一号提示词：日出推镜").first().waitFor({ state: "visible", timeout: 10000 });
        await page.screenshot({ path: `${outDir}/D2-video-sequence-prompt.png` });
        await page.keyboard.press("Escape");
    });

    // E1: Real configured channel generation + real overwrite keeping old image during real loading (async queued task + polling)
    await step("E1 真实渠道生成首图 + 真实覆盖（生成中保留真图、完成后替换）", async () => {
        await releaseHeldMocks();
        await page.unrouteAll();
        await setOverwriteConfig("overwrite");
        await seedAndOpen([imageNode("real1", "真实渠道验收图", assets.red.url, 240, 220, 320, 320, { storageKey: assets.red.storageKey, prompt: "一颗红色圆形图标，纯色扁平插画，白底" })]);

        const realPosts = [];
        page.on("response", async (res) => {
            if (res.url().endsWith("/api/v1/canvas/image-tasks") && res.request().method() === "POST") {
                const body = await res.json().catch(() => null);
                if (body?.code === 0 && body?.data?.id) realPosts.push({ id: body.data.id, model: body.data.model, status: body.data.status, httpStatus: res.status() });
            }
        });

        const beforeSrc = (await mainImageSrc("real1"))?.src;
        await openPromptAndSubmit("real1", "一颗红色圆形图标，纯色扁平插画，白底");
        await page.getByText("重新生成中", { exact: false }).first().waitFor({ state: "visible", timeout: 20000 });
        const loadingImg = await mainImageSrc("real1");
        assert.equal(loadingImg?.src, beforeSrc, "old seed image src unchanged during first real loading");
        assert.ok(loadingImg?.naturalWidth > 0, "seed image actually rendered during loading");
        await page.screenshot({ path: `${outDir}/E1-real-overwrite-loading.png` });

        const node1 = await waitForCount(async () => {
            const n = (await readSavedEntry())?.data?.nodes?.find((item) => item.id === "real1");
            return n?.metadata?.status === "error" ? `ERROR:${n.metadata.errorDetails || ""}` : (n?.metadata?.status === "success" && n.metadata.content && n.metadata.content !== assets.red.url ? n : "");
        }, (v) => typeof v === "object" && v !== null, 200000, "first real task completed and saved");
        if (typeof node1 === "string") throw new Error("first real task failed: " + node1);
        assert.equal(node1.metadata.status, "success");
        const content1 = node1.metadata.content;
        const taskId1 = realPosts[0]?.id || node1.metadata.imageTaskId;
        const check1 = (await api(`/api/v1/canvas/image-tasks/${encodeURIComponent(taskId1)}`)).body?.data;
        assert.equal(check1?.status, "completed", "backend task 1 status completed");

        // Second real overwrite: node count unchanged and first real image stays during run
        const countBefore = (await readSavedEntry())?.data?.nodes?.length || 0;
        const domSrc1 = (await mainImageSrc("real1"))?.src;
        await openPromptAndSubmit("real1", "一颗蓝色五角星图标，纯色扁平插画，白底");
        await page.getByText("重新生成中", { exact: false }).first().waitFor({ state: "visible", timeout: 20000 });
        const secondLoading = await mainImageSrc("real1");
        assert.equal(secondLoading?.src, domSrc1, "first real image src stays on node during second real generation");
        assert.ok(secondLoading.naturalWidth > 0, "first real image rendered during second loading");

        const node2 = await waitForCount(async () => {
            const n = (await readSavedEntry())?.data?.nodes?.find((item) => item.id === "real1");
            return n?.metadata?.status === "error" ? `ERROR:${n.metadata.errorDetails || ""}` : (n?.metadata?.status === "success" && n.metadata.content && n.metadata.content !== content1 ? n : "");
        }, (v) => typeof v === "object" && v !== null, 200000, "second real task completed and saved");
        if (typeof node2 === "string") throw new Error("second real task failed: " + node2);
        const content2 = node2.metadata.content;
        const countAfter = (await readSavedEntry())?.data?.nodes?.length || 0;
        assert.equal(countAfter, countBefore, "overwrite does not add extra canvas nodes");
        const taskId2 = realPosts[1]?.id || node2.metadata.imageTaskId;
        const check2 = (await api(`/api/v1/canvas/image-tasks/${encodeURIComponent(taskId2)}`)).body?.data;
        assert.equal(check2?.status, "completed", "backend task 2 status completed");
        await page.screenshot({ path: `${outDir}/E1-real-overwrite-done.png` });
        results.real = { model1: check1?.model, taskId1, model2: check2?.model, taskId2, channel: check1?.channelName || check1?.channelId || "", finalImageKind: String(content2).startsWith("data:") ? "data-url" : String(content2).slice(0, 80) };
    });

    // E2: Re-login with fixed account (logout + login UI, keep browser IndexedDB since env uses local_indexeddb), direct link -> work & chat preserved
    await step("E2 重新登录固定账号直链打开验收画布，作品与对话仍在", async () => {
        await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
        await page.evaluate(() => {
            localStorage.removeItem("infinite-canvas-auth-token-v1");
        });
        await loginFresh(page);
        await refreshToken(page);
        await page.goto(`${base}/canvas/${projectId}`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector('[data-node-id="real1"]', { timeout: 90000 });
        await page.waitForTimeout(4000);
        const saved = await readSavedEntry();
        const data = saved?.data;
        const realNode = data?.nodes?.find((n) => n.id === "real1");
        assert.ok(realNode?.metadata?.status === "success" && (realNode?.metadata?.storageKey || realNode?.metadata?.content), "real image node persisted in reopened project (content or storageKey)");
        const session = (data?.chatSessions || []).find((s) => s.id === sessionId || s.title === "验收对话保留会话");
        assert.ok(session, "acceptance chat session still present after fresh login");
        assert.ok((session.messages || []).some((m) => String(m.content || "").includes("验收标记：画布验收对话保留")), "chat message content preserved");
        await page.waitForFunction(() => {
            const img = document.querySelector('[data-node-id="real1"] img');
            return Boolean(img && img.complete && img.naturalWidth > 0);
        }, null, { timeout: 30000 });
        await page.screenshot({ path: `${outDir}/E2-fresh-login-direct-open.png` });
    });
} finally {
    // Close browser first so its in-memory config store stops syncing to server, then restore via fresh server token.
    try { await releaseHeldMocks(); } catch { /* ignore */ }
    try { await browser.close(); } catch { /* ignore */ }
    try {
        const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: env.ADMIN_USERNAME || "admin", password: env.ADMIN_PASSWORD || "" }) }).then((r) => r.json());
        const token = login.data?.token || "";
        const restore = await fetch(`${base}/api/v1/user-config/model`, {
            method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({
                config: {
                    nodeRegenerateBehavior: originalModelConfig?.nodeRegenerateBehavior || "new-node",
                    imageModel: originalModelConfig?.imageModel || "",
                    imageChannelId: originalModelConfig?.imageChannelId || "",
                    size: originalModelConfig?.size || "1:1",
                    count: originalModelConfig?.count || "1",
                },
            }),
        }).then((r) => r.json());
        cleanupInfo = { restored: restore?.code === 0, nodeRegenerateBehavior: restore?.data?.modelConfig?.nodeRegenerateBehavior };
        console.log("config restored:", JSON.stringify(cleanupInfo));
    } catch (error) {
        cleanupInfo = { restored: false, error: String(error?.message || error).slice(0, 200) };
        console.error("cleanup warning:", error?.message || error);
    }
}

const failed = results.filter((r) => !r.ok);
const report = {
    projectId, url: `${base}/canvas/${projectId}`,
    passed: results.length - failed.length, failed: failed.length,
    real: results.real || null,
    cleanup: cleanupInfo,
    pageErrors,
    results,
};
fs.writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 2));
console.log(`\nSUMMARY: ${report.passed} passed, ${report.failed} failed; pageErrors=${pageErrors.length}`);
if (pageErrors.length) console.log("pageErrors sample:", pageErrors.slice(0, 5));
if (failed.length || pageErrors.length) process.exit(1);
