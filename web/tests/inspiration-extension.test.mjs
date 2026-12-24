import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const extension = new URL("../../inspiration-extension/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", extension), "utf8"));
const worker = readFileSync(new URL(manifest.background.service_worker, extension), "utf8");
const imageBase64 = Buffer.from("image").toString("base64");

// Chrome 的 URL 会把主机名里的 * 编码成 %2A，Node 不会
class ChromeURL extends URL {
    get hostname() {
        return super.hostname.replaceAll("*", "%2A");
    }
}

function setup({ auth, tabs = [], tabTokens = {} } = {}) {
    const events = {};
    const listen = (name) => ({ addListener(callback) { events[name] = callback; } });
    const local = auth ? { canvasAuth: auth } : {};
    const menus = [];
    const registered = [];
    const uploads = [];
    const meCalls = [];
    let respond = () => ({ status: 200, ok: true, body: { code: 0, data: true, msg: "ok" } });
    let meRespond = () => ({ status: 200, ok: true, body: { code: 0, data: { id: "u1", role: "user" } } });
    const chrome = {
        action: { onClicked: listen("click"), setBadgeText() {}, setTitle() {} },
        contextMenus: {
            onClicked: listen("menu"),
            removeAll(callback) { menus.length = 0; callback(); },
            create(item) { menus.push(item); },
        },
        tabs: {
            query: async () => tabs,
            sendMessage: async () => {},
        },
        runtime: {
            id: "test",
            getManifest: () => manifest,
            onMessage: listen("message"),
            onInstalled: listen("install"),
            onStartup: listen("startup"),
        },
        storage: {
            local: {
                get: async () => ({ ...local }),
                set: async (record) => Object.assign(local, record),
                remove: async (keys) => { for (const key of [].concat(keys)) delete local[key]; },
            },
            onChanged: listen("storageChanged"),
        },
        scripting: {
            executeScript: async ({ target }) => [{ result: tabTokens[target.tabId] || "" }],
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
    const context = {
        chrome,
        URL: ChromeURL,
        fetch: async (url, options) => {
            if (url.endsWith("/api/auth/me")) {
                meCalls.push({ url, options });
                const result = meRespond(url, options);
                return { ...result, json: async () => result.body };
            }
            uploads.push({ url, options });
            const result = respond(url, options);
            return { ...result, json: async () => result.body };
        },
        FormData,
        Blob,
        Uint8Array,
        atob,
        AbortSignal,
    };
    runInNewContext(worker, context);
    context.readImage = async () => imageBase64;
    const send = (page, image = "https://mir-s3-cdn-cf.behance.net/project_modules/fs/abc.jpg", link) => new Promise((resolve) =>
        events.message({ type: "collect", image, link }, { id: "test", frameId: 0, url: page }, resolve));
    const postAuth = (origin, token) => new Promise((resolve) =>
        events.message({ type: "canvasAuth", token }, { id: "test", frameId: 0, url: `${origin}/` }, resolve));
    const status = (refresh = true) => new Promise((resolve) =>
        events.message({ type: "status", refresh }, { id: "test" }, resolve));
    return {
        context, chrome, local, uploads, meCalls, tabTokens, menus, registered, send, postAuth, status,
        setRespond: (fn) => { respond = fn; },
        setMeRespond: (fn) => { meRespond = fn; },
        install: () => events.install(),
    };
}

const sitesSource = readFileSync(new URL("sites.js", extension), "utf8");

function loadSites() {
    const context = {};
    runInNewContext(`${sitesSource}\n;globalThis.SITES = SITES;`, context);
    return context.SITES;
}

function setupPopup({ customSites = [], status = null } = {}) {
    const popup = readFileSync(new URL("popup.js", extension), "utf8");
    const elements = new Map();
    const listeners = {};
    const makeElement = () => ({
        textContent: "", innerHTML: "",
        addEventListener(type, callback) { listeners[type] = callback; },
        classList: { toggle() {} },
    });
    const document = { getElementById(id) { if (!elements.has(id)) elements.set(id, makeElement()); return elements.get(id); } };
    let optionsOpened = false;
    let closed = false;
    const chrome = {
        runtime: { sendMessage: async () => status, openOptionsPage: () => { optionsOpened = true; } },
        storage: { local: { get: async () => ({ customSites }) } },
    };
    const context = { chrome, document, window: { close() { closed = true; } }, URL };
    runInNewContext(`${sitesSource}\n${popup}`, context);
    return { el: (id) => document.getElementById(id), listeners, opened: () => optionsOpened, closed: () => closed };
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
        storage: { local: {
            get: async () => ({ ...storage }),
            set: async (record) => Object.assign(storage, record),
            remove: async (keys) => { for (const key of [].concat(keys)) delete storage[key]; },
        } },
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
    runInNewContext(`${options}\n;globalThis.__options = { hostOf, patternOf, drop, submit: () => form.listeners.submit({ preventDefault() {} }), saveCanvas: async (value) => { document.getElementById("canvas").value = value; await canvasForm.listeners.submit({ preventDefault() {} }); } };`, context);
    return { api: context.__options, storage, removedOrigins, registered, unregistered, el: (id) => document.getElementById(id), setFailRemove: (value) => { failRemove = value; } };
}

test("uses cached canvas login to upload directly without any canvas tab open", async () => {
    const state = setup({ auth: { origin: "http://192.168.1.243:8080", token: "tok-ip" } });
    const text = await state.send("https://www.behance.net/gallery/123/abc?x=1", undefined, "https://www.behance.net/gallery/123/abc?ref=1");
    assert.equal(text, "已采集到画布灵感");
    assert.equal(state.uploads.length, 1);
    assert.equal(state.uploads[0].url, "http://192.168.1.243:8080/api/v1/inspirations");
    assert.equal(state.uploads[0].options.headers.Authorization, "Bearer tok-ip");
    assert.equal(state.uploads[0].options.body.get("sourceUrl"), "https://www.behance.net/gallery/123/abc");
    assert.equal(state.uploads[0].options.body.get("title"), "网页参考图");
});

test("custom sites saved from the options page are permitted", async () => {
    const state = setup({ auth: { origin: "http://localhost:3000", token: "tok" } });
    state.local.customSites = [{ id: "custom-1", host: "dribbble.com", imageHost: "dribbble.com", page: "https://*.dribbble.com/*", image: "https://*.dribbble.com/*" }];
    assert.equal(await state.send("https://dribbble.com/shots/1", "https://cdn.dribbble.com/userupload/1.png"), "已采集到画布灵感");
});

test("reload re-registers custom site scripts and keeps them in the context menu", async () => {
    const state = setup();
    state.local.customSites = [{ id: "custom-1", host: "dribbble.com", imageHost: "cdn.dribbble.com", page: "https://*.dribbble.com/*", image: "https://*.cdn.dribbble.com/*" }];
    state.registered.length = 0;
    state.install();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(state.registered.map((script) => script.id), ["custom-1"]);
    assert.ok(state.menus[0].documentUrlPatterns.includes("https://*.dribbble.com/*"));
    assert.ok(state.menus[0].documentUrlPatterns.includes("https://*.huaban.com/*"));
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
    const normalSite = { id: "custom-2", host: "dribbble.com", imageHost: "cdn.dribbble.com", page: "https://*.dribbble.com/*", image: "https://*.cdn.dribbble.com/*" };
    const { api, storage, removedOrigins, unregistered, setFailRemove } = setupOptions([builtinSite, normalSite]);
    await api.drop(builtinSite);
    assert.deepEqual(storage.customSites.map((site) => site.id), ["custom-2"]);
    assert.deepEqual(removedOrigins, []);
    setFailRemove(true);
    await api.drop(normalSite);
    assert.deepEqual(storage.customSites, []);
    assert.deepEqual(unregistered, ["custom-1", "custom-2"]);
});

test("falls back to scanning open tabs for a canvas token and caches it", async () => {
    const state = setup({
        tabs: [{ id: 3, url: "https://huaban.com/" }, { id: 7, url: "http://192.168.1.243:9000/canvas/abc" }],
        tabTokens: { 7: "tab-token" },
    });
    assert.equal(await state.send("https://huaban.com/discovery", "https://gd-hbimg-edge.huaban.com/image"), "已采集到画布灵感");
    assert.deepEqual({ ...state.local.canvasAuth }, { origin: "http://192.168.1.243:9000", token: "tab-token" });
});

test("prompts login when no canvas token exists anywhere and skips upload", async () => {
    const state = setup();
    assert.match(await state.send("https://huaban.com/discovery"), /请先.*登录画布/);
    assert.equal(state.uploads.length, 0);
});

test("content script auth messages update token on login and clear only matching origin on logout", async () => {
    const state = setup({ auth: { origin: "http://192.168.1.243:8080", token: "old" } });
    await state.postAuth("http://192.168.1.243:8080", "new");
    assert.equal(state.local.canvasAuth.token, "new");
    await state.postAuth("http://localhost:3000", "");
    assert.equal(state.local.canvasAuth.token, "new");
    // 已绑定一个画布来源时，其他来源的非空 token 不会把上传目标切走
    await state.postAuth("http://localhost:3000", "other-token");
    assert.equal(state.local.canvasAuth.token, "new");
    assert.equal(state.meCalls.length, 0);
    await state.postAuth("http://192.168.1.243:8080", "");
    assert.equal(state.local.canvasAuth, undefined);
});

test("uses live token from an open tab of the cached origin instead of stale cached token", async () => {
    const state = setup({
        auth: { origin: "http://192.168.1.243:8080", token: "tokenA" },
        tabs: [{ id: 5, url: "http://192.168.1.243:8080/canvas/1" }],
        tabTokens: { 5: "tokenB" },
    });
    assert.equal(await state.send("https://huaban.com/discovery"), "已采集到画布灵感");
    assert.equal(state.uploads[0].options.headers.Authorization, "Bearer tokenB");
    assert.equal(state.local.canvasAuth.token, "tokenB");
});

test("clears cached token when an open tab of that origin is logged out, even though JWT is still valid", async () => {
    const state = setup({
        auth: { origin: "http://192.168.1.243:8080", token: "tokenA" },
        tabs: [{ id: 5, url: "http://192.168.1.243:8080/" }],
        tabTokens: { 5: "" },
    });
    assert.match(await state.send("https://huaban.com/discovery"), /请先.*登录画布/);
    assert.equal(state.uploads.length, 0);
    assert.equal(state.local.canvasAuth, undefined);
});

test("rejects spoofed localStorage token from a non-canvas origin and never uploads there", async () => {
    const state = setup({
        tabs: [{ id: 2, url: "https://other-site.example/" }],
        tabTokens: { 2: "spoofed-token" },
    });
    state.setMeRespond(() => ({ status: 200, ok: true, body: { code: 0, data: { id: "guest", role: "guest" } } }));
    assert.match(await state.send("https://huaban.com/discovery"), /请先.*登录画布/);
    // 公网来源连校验请求都不发
    assert.equal(state.meCalls.length, 0);
    assert.equal(state.uploads.length, 0);
    assert.equal(state.local.canvasAuth, undefined);
    // 伪造来源发消息也不会被缓存
    await state.postAuth("https://other-site.example", "spoofed-token");
    assert.equal(state.local.canvasAuth, undefined);
});

test("rejects a public website that fakes a valid /api/auth/me response", async () => {
    const state = setup({
        tabs: [{ id: 2, url: "https://evil.example/" }],
        tabTokens: { 2: "fake-token" },
    });
    state.setMeRespond(() => ({ status: 200, ok: true, body: { code: 0, data: { id: "u1", role: "user" } } }));
    assert.match(await state.send("https://huaban.com/discovery"), /请先.*登录画布/);
    assert.equal(state.meCalls.length, 0);
    assert.equal(state.uploads.length, 0);
    assert.equal(state.local.canvasAuth, undefined);
});

test("allows a domain canvas origin configured in options", async () => {
    const state = setup({
        tabs: [{ id: 2, url: "https://huabu.example.com/canvas/1" }],
        tabTokens: { 2: "tok" },
    });
    state.local.canvasOrigin = "https://huabu.example.com";
    assert.equal(await state.send("https://huaban.com/discovery"), "已采集到画布灵感");
    assert.equal(state.local.canvasAuth.origin, "https://huabu.example.com");
});

test("options page normalizes the configured canvas origin and rejects invalid input", async () => {
    const { api, storage, el } = setupOptions();
    await api.saveCanvas("https://Huabu.Example.com/canvas/1?x=1");
    assert.equal(storage.canvasOrigin, "https://huabu.example.com");
    assert.match(el("msg").textContent, /已保存画布地址/);
    await api.saveCanvas("not a url");
    assert.equal(storage.canvasOrigin, "https://huabu.example.com");
    assert.match(el("msg").textContent, /请输入正确的画布地址/);
    await api.saveCanvas("");
    assert.equal(storage.canvasOrigin, undefined);
});

test("401 clears the rejected token and asks for fresh login", async () => {
    const state = setup({ auth: { origin: "http://192.168.1.243:8080", token: "expired" } });
    state.setRespond(() => ({ status: 401, ok: false, body: { code: 1, data: null, msg: "未登录或权限不足" } }));
    assert.match(await state.send("https://huaban.com/discovery"), /登录已失效/);
    assert.equal(state.local.canvasAuth, undefined);
});

test("burst collects upload one at a time", async () => {
    const state = setup({ auth: { origin: "http://localhost:3000", token: "tok" } });
    const baseFetch = state.context.fetch;
    let active = 0;
    let peak = 0;
    state.context.fetch = async (url, options) => {
        active++;
        peak = Math.max(peak, active);
        try {
            await new Promise((resolve) => setTimeout(resolve, 5));
            return await baseFetch(url, options);
        } finally {
            active--;
        }
    };
    const results = await Promise.all(Array.from({ length: 5 }, () => state.send("https://huaban.com/discovery", "https://gd-hbimg-edge.huaban.com/image")));
    assert.deepEqual(results, Array(5).fill("已采集到画布灵感"));
    assert.equal(peak, 1);
});

test("popup status message works without a frame id and refreshes from tabs", async () => {
    const state = setup({
        tabs: [{ id: 7, url: "http://192.168.1.243:9000/canvas/abc" }],
        tabTokens: { 7: "tab-token" },
    });
    const result = await state.status();
    assert.equal(result.origin, "http://192.168.1.243:9000");
    assert.equal(state.local.canvasAuth.token, "tab-token");
});

test("popup site list matches manifest collection and image patterns", () => {
    const sites = loadSites();
    const matches = manifest.content_scripts[0].matches;
    assert.deepEqual(Array.from(sites.filter((site) => site.page), (site) => site.page).sort(), [...matches].sort());
    for (const site of sites) {
        assert.ok(site.category && site.name && site.desc, `${site.name} 缺少展示信息`);
        assert.match(site.url, /^https:\/\//);
        assert.match(site.icon, /^site-icons\/[a-z0-9-]+\.png$/);
        assert.ok(existsSync(new URL(site.icon, extension)), `${site.name} 缺少本地图标 ${site.icon}`);
        if (!site.page) {
            assert.equal(site.images, undefined, `${site.name} 仅浏览站点不应有图片权限`);
            continue;
        }
        assert.ok(site.images.length > 0, `${site.name} 缺少图片权限`);
        for (const image of site.images) assert.ok(manifest.host_permissions.includes(image), `${site.name} 缺少图片权限 ${image}`);
    }
});

test("popup lists built-in sites by category, custom sites and login status", async () => {
    const popup = setupPopup({
        customSites: [{ id: "custom-1", host: "example.com", imageHost: "cdn.example.com", page: "https://*.example.com/*", image: "https://*.cdn.example.com/*" }],
        status: { origin: "http://192.168.1.243:8080" },
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const html = popup.el("sites").innerHTML;
    assert.match(html, /设计社区/);
    assert.match(html, /家居与素材/);
    assert.doesNotMatch(html, /包装与工业|营销与广告|工具与资源/);
    for (const site of loadSites()) assert.ok(html.includes(`<b>${site.name.replace(/&/g, "&amp;")}</b>`), `缺少 ${site.name}`);
    assert.match(html, /src="site-icons\/yidoutang\.png"/);
    assert.doesNotMatch(html, /仅浏览/);
    assert.match(html, /我的站点/);
    assert.match(html, /example\.com/);
    assert.doesNotMatch(html.split('href="https://example.com/"')[1].split("</a>")[0], /仅浏览/);
    assert.match(popup.el("status").textContent, /已登录画布：http:\/\/192\.168\.1\.243:8080/);
    popup.listeners.click();
    assert.equal(popup.opened(), true);
    assert.equal(popup.closed(), true);
});

test("popup reports missing canvas login", async () => {
    const popup = setupPopup({ status: null });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.match(popup.el("status").textContent, /未检测到画布登录/);
});

test("built-in sites allow images from their own CDN", async () => {
    const state = setup({ auth: { origin: "http://localhost:3000", token: "tok" } });
    assert.equal(await state.send("https://huaban.com/discovery", "https://gd-hbimg-edge.huaban.com/image"), "已采集到画布灵感");
    assert.equal(await state.send("https://www.pinterest.com/pin/1/", "https://i.pinimg.com/736x/a.jpg"), "已采集到画布灵感");
    assert.equal(await state.send("https://www.zcool.com.cn/work/1.html", "https://img.zcool.cn/community/a.jpg"), "已采集到画布灵感");
    assert.equal(await state.send("https://www.behance.net/gallery/1/a", "https://mir-s3-cdn-cf.behance.net/a.jpg"), "已采集到画布灵感");
    assert.equal(await state.send("https://www.yidoutang.com/guide/1.html", "https://fcimgfast.yidoutang.com/a.jpg"), "已采集到画布灵感");
    assert.equal(await state.send("https://unsplash.com/photos/1", "https://images.unsplash.com/photo-1.jpg"), "已采集到画布灵感");
    assert.equal(await state.send("https://www.pexels.com/photo/1/", "https://images.pexels.com/photos/1/a.jpeg"), "已采集到画布灵感");
});
