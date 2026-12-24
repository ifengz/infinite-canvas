import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const extension = new URL("../../inspiration-extension/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", extension), "utf8"));
const worker = readFileSync(new URL(manifest.background.service_worker, extension), "utf8");

// Chrome 的 URL 会把主机名里的 * 编码成 %2A，Node 不会
class ChromeURL extends URL {
    get hostname() {
        return super.hostname.replaceAll("*", "%2A");
    }
}

function setup() {
    const events = {};
    const listen = (name) => ({ addListener(callback) { events[name] = callback; } });
    const storage = {};
    const local = {};
    const delivered = [];
    const chrome = {
        action: { onClicked: listen("connect"), setBadgeText() {}, setTitle() {} },
        contextMenus: { onClicked: listen("menu") },
        runtime: { id: "test", getManifest: () => manifest, onMessage: listen("message"), onInstalled: listen("install") },
        storage: {
            session: {
                get: () => ({ ...storage }),
                set: (record) => Object.assign(storage, record),
                remove: (key) => { delete storage[key]; },
            },
            local: {
                get: async () => ({ ...local }),
                set: async (record) => Object.assign(local, record),
            },
            onChanged: listen("storageChanged"),
        },
        scripting: { executeScript({ target, args }) {
            if (args[1].connect) return [{ documentId: `doc-${target.tabId}`, result: target.tabId ? { session: `session-${target.tabId}` } : null }];
            delivered.push(target.documentIds[0]);
            return [{ result: { saved: true } }];
        } },
    };
    const context = { chrome, URL: ChromeURL };
    runInNewContext(worker, context);
    context.readImage = async () => "image";
    const connect = (id) => events.connect({ id, url: `http://localhost:2325/canvas/${id}` });
    const send = (page, image) => new Promise((resolve) => events.message({ type: "collect", image },
        { id: "test", frameId: 0, url: page }, resolve));
    const collect = () => send("https://huaban.com/discovery", "https://gd-hbimg-edge.huaban.com/image");
    return { context, connect, collect, send, delivered, local };
}

test("behance pages and its image CDN are permitted", async () => {
    const { connect, send } = setup();
    await connect(1);
    assert.equal(await send("https://www.behance.net/gallery/123/abc", "https://mir-s3-cdn-cf.behance.net/project_modules/fs/abc.jpg"), "已采集到画布灵感");
});

test("custom sites saved from the options page are permitted", async () => {
    const { connect, send, local } = setup();
    await connect(1);
    local.customSites = [{ id: "custom-1", host: "dribbble.com", imageHost: "dribbble.com", page: "https://*.dribbble.com/*", image: "https://*.dribbble.com/*" }];
    assert.equal(await send("https://dribbble.com/shots/1", "https://cdn.dribbble.com/userupload/1.png"), "已采集到画布灵感");
});

test("failed reconnect clears the old target", async () => {
    const { connect, collect, delivered } = setup();
    await connect(1);
    await collect();
    await connect(0);
    assert.match(await collect(), /连接/);
    assert.deepEqual(delivered, ["doc-1"]);
});

test("a download cannot follow a changed receiver", async () => {
    const { context, connect, collect, delivered } = setup();
    await connect(1);
    const download = Promise.withResolvers();
    const started = Promise.withResolvers();
    context.readImage = () => { started.resolve(); return download.promise; };
    const pending = collect();
    const queued = collect();
    await started.promise;
    await connect(2);
    download.resolve("image");
    assert.match(await pending, /连接/);
    assert.match(await queued, /连接/);
    await collect();
    assert.deepEqual(delivered, ["doc-2"]);
});

test("burst waits for the previous receipt before downloading the next image", async () => {
    const { context, connect, collect, delivered } = setup();
    await connect(1);
    const execute = context.chrome.scripting.executeScript;
    const receipt = Promise.withResolvers();
    const started = Promise.withResolvers();
    let downloads = 0;
    context.readImage = async () => { downloads++; return "image"; };
    context.chrome.scripting.executeScript = async (request) => {
        const reply = execute(request);
        started.resolve();
        await receipt.promise;
        return reply;
    };
    const burst = Array.from({ length: 5 }, collect);
    await started.promise;
    assert.equal(downloads, 1);
    receipt.resolve();
    assert.deepEqual(await Promise.all(burst), Array(5).fill("已采集到画布灵感"));
    assert.deepEqual(delivered, Array(5).fill("doc-1"));
});

test("missing receipt reports uncertainty, not a disconnected canvas", async () => {
    const { context } = setup();
    Object.assign(context, {
        location: { origin: "http://localhost", pathname: "/canvas/test" },
        MessageChannel, window: { postMessage(_payload, _origin, [port]) { port.close(); } },
        setTimeout: (callback) => queueMicrotask(callback),
    });
    assert.match((await context.deliver(context.location.origin, {})).error, /尚未确认保存/);
    assert.equal(await context.deliver(context.location.origin, { connect: true }), null);
});
