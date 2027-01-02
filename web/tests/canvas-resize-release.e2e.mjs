// Regression E2E for image/node resize getting stuck after mouse release.
// Covers: normal mouseup, mouseup swallowed by an overlay stopPropagation, window blur (Alt-Tab), and mouse re-entry with buttons=0 after release outside window.
// Run: node web/tests/canvas-resize-release.e2e.mjs (against shared dev http://127.0.0.1:2325 by default; self-cleans temp projects).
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
const outDir = root + "/.ego-tmp/canvas-resize-release";
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err?.message || err)));
const createdIds = [];
const results = [];

async function api(path, options = {}) {
    const response = await fetch(base + path, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    return response.json().catch(() => null);
}
let token = "";
async function authed(path, options = {}) {
    return api(path, { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) } });
}

async function openFreshProject(tag) {
    const pid = `ResizeE2E_${tag}_${Date.now()}`;
    createdIds.push(pid);
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    const now = new Date().toISOString();
    const data = { id: pid, title: pid, createdAt: now, updatedAt: now,
        nodes: [{ id: "img1", type: "image", title: "测试图片", position: { x: 300, y: 250 }, width: 280, height: 280, metadata: { status: "success", content: "/guide-mint.webp", prompt: "测试" } }],
        connections: [], chatSessions: [], activeChatId: null, viewport: { x: 0, y: 0, k: 1 }, backgroundMode: "dots", showImageInfo: false, sidePanel: { open: false }, agentPanel: { open: false } };
    const created = await authed("/api/v1/canvas/projects", { method: "POST", body: JSON.stringify({ baseUpdatedAt: "", data }) });
    assert.equal(created?.code, 0, "create temp project: " + JSON.stringify(created)?.slice(0, 200));
    await page.goto(`${base}/canvas/${pid}?t=${Date.now()}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-node-id="img1"]', { timeout: 90000 });
    await page.waitForTimeout(1200);
    const b = await page.locator('[data-node-id="img1"]').first().boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(400);
}

async function nodeWidth() {
    return page.evaluate(() => {
        const els = [...document.querySelectorAll('[data-node-id="img1"]')].filter((el) => el.style.transform || el.style.width);
        return Math.max(...els.map((el) => el.getBoundingClientRect().width));
    });
}

async function startResizeDrag(dx = 50, dy = 40) {
    const h = await page.evaluate(() => {
        const br = [...document.querySelectorAll("div")].find((d) => d.className.includes("size-7") && d.className.includes("cursor-nwse-resize") && d.className.includes("-right-") && d.className.includes("-bottom-"));
        if (!br) return null;
        const r = br.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    assert.ok(h, "bottom-right resize handle exists");
    await page.mouse.move(h.x, h.y);
    await page.mouse.down();
    await page.mouse.move(h.x + dx, h.y + dy, { steps: 6 });
    await page.waitForTimeout(150);
}

async function check(name, fn) {
    try { await fn(); results.push({ name, ok: true }); console.log(`[PASS] ${name}`); }
    catch (error) { results.push({ name, ok: false, error: String(error?.message || error).slice(0, 300) }); console.error(`[FAIL] ${name}: ${error?.message || error}`); }
}

try {
    await page.goto(base + "/login", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("input[type='password']", { timeout: 30000 });
    const ins = page.locator("input:visible");
    let uf = false;
    for (let i = 0; i < (await ins.count()); i++) {
        if (!uf && (await ins.nth(i).getAttribute("type")) !== "password") { await ins.nth(i).fill(env.ADMIN_USERNAME || "admin"); uf = true; }
    }
    await page.locator("input[type='password']").fill(env.ADMIN_PASSWORD || "");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !location.pathname.includes("/login"), null, { timeout: 30000 });
    token = await page.evaluate(() => JSON.parse(localStorage.getItem("infinite-canvas-auth-token-v1") || "{}").state?.token || "");

    await check("1 正常拖四角松手后停止缩放", async () => {
        await openFreshProject("normal");
        await startResizeDrag(50, 40);
        assert.ok(await nodeWidth() > 280, "drag enlarged node");
        await page.mouse.up();
        const w1 = await nodeWidth();
        await page.mouse.move(150, 120); await page.mouse.move(950, 700);
        await page.waitForTimeout(200);
        assert.ok(Math.abs(await nodeWidth() - w1) < 1, "width unchanged after mouseup");
    });

    await check("2 松手被上层浮层 stopPropagation 拦截仍停止缩放", async () => {
        await openFreshProject("intercepted");
        await startResizeDrag(40, 30);
        await page.evaluate(() => {
            const trap = document.createElement("div");
            trap.id = "resize-mouseup-trap";
            trap.style.cssText = "position:fixed;left:0;top:0;width:2000px;height:1000px;z-index:99999;";
            trap.addEventListener("mouseup", (e) => e.stopPropagation());
            document.body.appendChild(trap);
        });
        await page.mouse.up();
        await page.evaluate(() => document.getElementById("resize-mouseup-trap")?.remove());
        await page.mouse.move(150, 120);
        await page.waitForTimeout(100);
        const w1 = await nodeWidth();
        await page.mouse.move(950, 680, { steps: 10 });
        await page.waitForTimeout(200);
        const w2 = await nodeWidth();
        assert.ok(Math.abs(w2 - w1) < 1, `width kept changing after swallowed mouseup: ${w1} -> ${w2}`);
        await page.screenshot({ path: `${outDir}/intercepted-release-stops.png` });
    });

    await check("3 窗口 blur（Alt-Tab/切窗口）后停止缩放", async () => {
        await openFreshProject("blur");
        await startResizeDrag(40, 30);
        await page.evaluate(() => window.dispatchEvent(new Event("blur")));
        await page.waitForTimeout(200);
        const w1 = await nodeWidth();
        await page.evaluate(() => {
            window.dispatchEvent(new MouseEvent("mousemove", { clientX: 200, clientY: 120, bubbles: true, buttons: 0 }));
            window.dispatchEvent(new MouseEvent("mousemove", { clientX: 950, clientY: 680, bubbles: true, buttons: 0 }));
        });
        await page.waitForTimeout(200);
        const w2 = await nodeWidth();
        assert.ok(Math.abs(w2 - w1) < 1, `width changed after blur: ${w1} -> ${w2}`);
    });

    await check("4 窗口外松手无 blur 直接带 buttons=0 移回鼠标也立即停止", async () => {
        await openFreshProject("buttons0");
        await startResizeDrag(40, 30);
        await page.evaluate(() => { window.dispatchEvent(new MouseEvent("mousemove", { clientX: 450, clientY: 350, bubbles: true, buttons: 0 })); });
        await page.waitForTimeout(200);
        const w1 = await nodeWidth();
        await page.evaluate(() => { window.dispatchEvent(new MouseEvent("mousemove", { clientX: 950, clientY: 680, bubbles: true, buttons: 0 })); });
        await page.waitForTimeout(200);
        const w2 = await nodeWidth();
        assert.ok(Math.abs(w2 - w1) < 1, `width kept changing on buttons=0 mousemove: ${w1} -> ${w2}`);
    });

    await check("5 只点击把手未移动不产生多余撤销记录", async () => {
        await openFreshProject("noop-click");
        const posOf = () => page.evaluate(() => {
            const el = [...document.querySelectorAll('[data-node-id="img1"]')].find((node) => node.style.transform || node.style.left);
            const m = el?.style?.transform?.match(/translate\(([-\d.]+)px/);
            return m ? Number(m[1]) : parseFloat(el?.style?.left || "0");
        });
        const startX = await posOf();
        // Move node by +100px in world so we have a real undoable edit
        const b = await page.locator('[data-node-id="img1"]').first().boundingBox();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width / 2 + 100, b.y + b.height / 2, { steps: 8 });
        await page.mouse.up();
        await page.waitForTimeout(500);
        const movedX = await posOf();
        assert.ok(movedX > startX + 50, `node moved: ${startX} -> ${movedX}`);

        // Pure click on resize handle with zero movement
        const hc = await page.evaluate(() => {
            const br = [...document.querySelectorAll("div")].find((d) => d.className.includes("size-7") && d.className.includes("cursor-nwse-resize") && d.className.includes("-right-") && d.className.includes("-bottom-"));
            const r = br.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        await page.mouse.click(hc.x, hc.y);
        await page.waitForTimeout(200);

        await page.keyboard.press("Control+z");
        await page.waitForTimeout(300);
        const afterUndoX = await posOf();
        assert.ok(Math.abs(afterUndoX - startX) < 2, `Ctrl+Z should undo the node move, but bogus resize edit popped instead: afterUndoX=${afterUndoX}, startX=${startX}, movedX=${movedX}`);
    });
} finally {
    await browser.close();
    if (token && createdIds.length) {
        await fetch(`${base}/api/v1/canvas/projects/delete`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ ids: createdIds }) }).catch(() => {});
    }
}

const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY: ${results.length - failed.length} passed, ${failed.length} failed; pageErrors=${pageErrors.length}`);
if (failed.length || pageErrors.length) {
    if (pageErrors.length) console.log("pageErrors:", pageErrors.slice(0, 3));
    process.exit(1);
}
