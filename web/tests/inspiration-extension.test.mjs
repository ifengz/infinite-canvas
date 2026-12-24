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
    const menus = [];
    const registered = [];
    const chrome = {
        action: { onClicked: listen("connect"), setBadgeText() {}, setTitle() {} },
        contextMenus: {
            onClicked: listen("menu"),
            removeAll(callback) { menus.length = 0; callback(); },
            create(item) { menus.push(item); },
        },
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
        scripting: {
            executeScript({ target, args }) {
                if (args[1].connect) return [{ documentId: `doc-${target.tabId}`, result: target.tabId ? { session: `session-${target.tabId}` } : null }];
                delivered.push(target.documentIds[0]);
                return [{ result: { saved: true } }];
            },
            getRegisteredContentScripts: async () => registered.map((script) => ({ ...script })),
            registerContentScripts: async (scripts) => { registered.push(...scripts); },
            unregisterContentScripts: async ({ ids }) => {
                for (const id of ids) {
                    const index = registered.findIndex((script) => script.id === id);
                    if (index >= 0) registered.splice(index, 1);
                }
            },
        },
    };
    const context = { chrome, URL: ChromeURL };
    runInNewContext(worker, context);
    context.readImage = async () => "image";
    const connect = (id) => events.connect({ id, url: `http://localhost:2325/canvas/${id}` });
    const send = (page, image) => new Promise((resolve) => events.message({ type: "collect", image },
        { id: "test", frameId: 0, url: page }, resolve));
    const collect = () => send("https://huaban.com/discovery", "https://gd-hbimg-edge.huaban.com/image");
    return { context, connect, collect, send, delivered, local, menus, registered, install: () => events.install() };
}

function setupOptions(customSites = []) {
    const options = readFileSync(new URL("options.js", extension), "utf8");
    const storage = { customSites: [...customSites] };
    const removedOrigins = [];
    const registered = [];
    const unregistered = [];
    let failRemove = false;
    const elements = new Map();
    const makeElement = () => ({
        textContent: "", value: "", listeners: {},
        addEventListener(type, callback) { this.listeners[type] = callback; },
        replaceChildren() {}, reset() {}, append() {},
    });
    const document = {
        getElementById(id) { if (!elements.has(id)) elements.set(id, makeElement()); return elements.get(id); },
        createElement: makeElement,
    };
    const domain = (pattern) => pattern.replace(/^https:\/\/(\*\.)?/, "").replace(/\/.*$/, "");
    const chrome = {
        runtime: { getManifest: () => manifest },
        storage: { local: { get: async () => ({ ...storage }), set: async (record) => Object.assign(storage, record) } },
        permissions: {
            request: async () => true,
            remove: async ({ origins }) => {
                const builtin = manifest.host_permissions.map(domain);
                if (failRemove || origins.some((origin) => builtin.includes(domain(origin)))) throw new Error("Cannot remove permission");
                removedOrigins.push(...origins);
            },
        },
        scripting: {
            registerContentScripts: async (scripts) => { registered.push(...scripts); },
            unregisterContentScripts: async ({ ids }) => { unregistered.push(...ids); },
        },
    };
    const context = { chrome, document, URL };
    runInNewContext(`${options}\n;globalThis.__options = { hostOf, patternOf, drop, submit: () => form.listeners.submit({ preventDefault() {} }) };`, context);
    return { api: context.__options, storage, removedOrigins, registered, unregistered, el: (id) => document.getElementById(id), setFailRemove: (value) => { failRemove = value; } };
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

test("reload re-registers custom site scripts and keeps them in the context menu", async () => {
    const { local, menus, registered, install } = setup();
    local.customSites = [{ id: "custom-1", host: "dribbble.com", imageHost: "cdn.dribbble.com", page: "https://*.dribbble.com/*", image: "https://*.cdn.dribbble.com/*" }];
    // 模拟扩展重新加载后 Chrome 清空动态内容脚本
    registered.length = 0;
    install();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(registered.map((script) => script.id), ["custom-1"]);
    assert.deepEqual([...registered[0].matches], ["https://*.dribbble.com/*"]);
    assert.ok(menus[0].documentUrlPatterns.includes("https://*.dribbble.com/*"));
    assert.ok(menus[0].documentUrlPatterns.includes("https://*.huaban.com/*"));
});

test("options page strips www and path when building patterns", () => {
    const { api } = setupOptions();
    assert.equal(api.hostOf("https://www.Dribbble.com/shots/1?x=1"), "dribbble.com");
    assert.equal(api.hostOf("*.Example.com/abc"), "example.com");
    assert.equal(api.patternOf("dribbble.com"), "https://*.dribbble.com/*");
});

test("options page rejects built-in domains before asking for permission", () => {
    const { api, el } = setupOptions();
    el("site").value = "https://www.huaban.com/discovery";
    api.submit();
    assert.match(el("msg").textContent, /已内置/);
});

test("deleting a custom site still saves when its origin cannot be removed", async () => {
    const builtinSite = { id: "custom-1", host: "huaban.com", imageHost: "huaban.com", page: "https://*.huaban.com/*", image: "https://*.huaban.com/*" };
    const normalSite = { id: "custom-2", host: "dribbble.com", imageHost: "dribbble.com", page: "https://*.dribbble.com/*", image: "https://*.dribbble.com/*" };
    const { api, storage, removedOrigins, unregistered, setFailRemove } = setupOptions([builtinSite, normalSite]);
    await api.drop(builtinSite);
    assert.deepEqual(storage.customSites.map((site) => site.id), ["custom-2"]);
    assert.deepEqual(removedOrigins, []);
    setFailRemove(true);
    await api.drop(normalSite);
    assert.deepEqual(storage.customSites, []);
    assert.deepEqual(unregistered, ["custom-1", "custom-2"]);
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
