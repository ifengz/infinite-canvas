const manifest = chrome.runtime.getManifest();
const builtinSites = manifest.content_scripts[0].matches;
const builtinImages = manifest.host_permissions.filter((pattern) => pattern !== "http://*/*" && pattern !== "https://*/*");
const needLogin = "请先在浏览器登录画布网站，再采集图片";
const expiredLogin = "画布登录已失效，请重新登录画布后再采集";
const limit = 32 * 1024 * 1024;
let pending = Promise.resolve();

function permitted(value, patterns) {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    return patterns.some((pattern) => {
        // Chrome 会把模式里的 * 编码成 %2A，域名不能从 new URL(pattern) 取
        const domain = pattern.replace(/^https:\/\/(\*\.)?/, "").replace(/\/.*$/, "");
        return url.hostname === domain || url.hostname.endsWith(`.${domain}`);
    });
}

async function allowedPatterns() {
    const { customSites = [] } = await chrome.storage.local.get("customSites");
    return {
        sites: [...builtinSites, ...customSites.map((site) => site.page)],
        images: [...builtinImages, ...customSites.map((site) => site.image)],
    };
}

function withoutParams(value) {
    const url = new URL(value);
    return url.origin + url.pathname;
}

// 注入到标签页里执行，函数体必须自包含（不能引用外部常量）
function readToken() {
    try {
        return JSON.parse(localStorage.getItem("infinite-canvas-auth-token-v1") || "{}")?.state?.token || "";
    } catch {
        return "";
    }
}

function tabOrigin(url) {
    try {
        return new URL(url).origin;
    } catch {
        return "";
    }
}

// 返回 null 表示注入失败（如页面加载中），返回空串表示确实未登录
async function readTabToken(tabId) {
    try {
        const [reply] = await chrome.scripting.executeScript({ target: { tabId }, func: readToken });
        return typeof reply?.result === "string" ? reply.result : "";
    } catch {
        return null;
    }
}

// 只信任本机/内网地址或选项页指定的画布地址，避免任意网站伪造 /api/auth/me 把上传目标劫走
function localHost(hostname) {
    const host = hostname.replace(/^\[|\]$/g, "");
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
    const parts = host.split(".").map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
    return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168);
}

async function allowedCanvasOrigin(origin) {
    const { canvasOrigin } = await chrome.storage.local.get("canvasOrigin");
    if (canvasOrigin && canvasOrigin === origin) return true;
    try {
        return localHost(new URL(origin).hostname);
    } catch {
        return false;
    }
}

// 校验目标确实是画布后端且 token 有效（/api/auth/me 对无效 token 也返回 200，但 role 为 guest）
async function verifyAuth(origin, token) {
    if (!(await allowedCanvasOrigin(origin))) return null;
    try {
        const response = await fetch(`${origin}/api/auth/me`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(3000),
        });
        const result = await response.json();
        const user = result?.code === 0 ? result.data : null;
        return user?.id && user.role && user.role !== "guest" ? { origin, token } : null;
    } catch {
        return null;
    }
}

async function syncFromTabs(preferOrigin = "") {
    const { canvasAuth } = await chrome.storage.local.get("canvasAuth");
    const lock = canvasAuth?.origin || "";
    const tabs = (await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] }))
        .map((tab) => ({ tab, origin: tab.url ? tabOrigin(tab.url) : "" }))
        .filter((entry) => entry.tab.id && entry.origin && (!lock || entry.origin === lock))
        .sort((a, b) => Number(b.origin === preferOrigin) - Number(a.origin === preferOrigin));
    for (const { tab, origin } of tabs) {
        const token = await readTabToken(tab.id);
        if (!token) continue;
        const auth = await verifyAuth(origin, token);
        if (auth) {
            await chrome.storage.local.set({ canvasAuth: auth });
            return auth;
        }
    }
    return null;
}

async function currentAuth(refresh = false) {
    const { canvasAuth } = await chrome.storage.local.get("canvasAuth");
    if (!canvasAuth?.origin || !canvasAuth?.token) return syncFromTabs();
    if (refresh) {
        const synced = await syncFromTabs(canvasAuth.origin);
        if (synced) return synced;
    }
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
    const tab = tabs.find((item) => item.id && item.url && tabOrigin(item.url) === canvasAuth.origin);
    // 没有打开该来源的标签页时才使用缓存 token
    if (!tab) return canvasAuth;
    const token = await readTabToken(tab.id);
    if (token === null) return canvasAuth;
    if (!token) {
        await chrome.storage.local.remove("canvasAuth");
        return null;
    }
    if (token !== canvasAuth.token) await chrome.storage.local.set({ canvasAuth: { origin: canvasAuth.origin, token } });
    return { origin: canvasAuth.origin, token };
}

async function handleAuth(token, url) {
    const origin = tabOrigin(url);
    if (!origin) return false;
    const { canvasAuth } = await chrome.storage.local.get("canvasAuth");
    if (token) {
        if (canvasAuth?.origin === origin) {
            if (canvasAuth.token !== token) await chrome.storage.local.set({ canvasAuth: { origin, token } });
        } else if (!canvasAuth?.origin) {
            const auth = await verifyAuth(origin, token);
            if (!auth) return false;
            await chrome.storage.local.set({ canvasAuth: auth });
        }
        return true;
    }
    if (canvasAuth?.origin === origin) await chrome.storage.local.remove("canvasAuth");
    return true;
}

async function badge(tabId, text, title) {
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setTitle({ tabId, title });
}

async function readImage(url) {
    const response = await fetch(url, { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(15000) });
    if (!response.ok || !response.body) throw new Error("读取失败");
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
            await reader.cancel();
            throw new Error("图片超过 32 MB");
        }
        chunks.push(value);
    }
    return new Promise((resolve, reject) => {
        const file = new FileReader();
        file.onerror = () => reject(file.error);
        file.onload = () => resolve(file.result.split(",")[1]);
        file.readAsDataURL(new Blob(chunks));
    });
}

async function saveToCanvas(auth, base64, sourceUrl, sourceImageUrl) {
    try {
        const form = new FormData();
        form.append("file", new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))]), "image");
        form.append("title", "网页参考图");
        form.append("sourceUrl", sourceUrl);
        form.append("sourceImageUrl", sourceImageUrl);
        const response = await fetch(`${auth.origin}/api/v1/inspirations`, {
            method: "POST",
            headers: { Authorization: `Bearer ${auth.token}` },
            body: form,
            signal: AbortSignal.timeout(30000),
        });
        const result = await response.json().catch(() => null);
        if (response.status === 401) {
            const { canvasAuth } = await chrome.storage.local.get("canvasAuth");
            if (canvasAuth?.token === auth.token) await chrome.storage.local.remove("canvasAuth");
            return expiredLogin;
        }
        if (!response.ok || result?.code !== 0 || typeof result.data !== "boolean") return result?.msg || "灵感保存失败，请稍后重试";
        return result.data ? "已采集到画布灵感" : "灵感中已有这张图";
    } catch {
        return "无法连接画布服务，请确认画布服务已启动";
    }
}

async function collect(image, link, page) {
    const allowed = await allowedPatterns();
    if (!permitted(page, allowed.sites) || !permitted(image, allowed.images)) return "暂不支持这张图片，请手动导入";
    if (!(await currentAuth())?.token) return needLogin;
    const sourceUrl = withoutParams(link && permitted(link, allowed.sites) ? link : page);
    const base64 = await readImage(image);
    const auth = await currentAuth();
    if (!auth?.token) return needLogin;
    return saveToCanvas(auth, base64, sourceUrl, withoutParams(image));
}

function capture(image, link, page) {
    pending = pending.then(() => collect(image, link, page))
        .catch((error) => error?.message === "图片超过 32 MB" ? error.message : "无法读取图片，请复制后在灵感中粘贴");
    return pending;
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (request?.type === "status") {
        currentAuth(request.refresh).then((auth) => respond(auth ? { origin: auth.origin } : null), () => respond(null));
        return true;
    }
    if (sender.frameId !== 0) return;
    if (request?.type === "collect") {
        capture(request.image, request.link, sender.url).then(respond);
        return true;
    }
    if (request?.type === "canvasAuth" && sender.url) {
        handleAuth(request.token, sender.url).then(respond, () => respond(false));
        return true;
    }
});

function buildMenu() {
    allowedPatterns().then((allowed) => {
        chrome.contextMenus.removeAll(() => {
            chrome.contextMenus.create({ id: "collect", title: "采集到画布灵感", contexts: ["image"], documentUrlPatterns: allowed.sites });
        });
    });
}

// Chrome 会在扩展重新加载/更新后清掉动态注册的内容脚本，需要按配置重新注册
async function syncScripts() {
    const { customSites = [] } = await chrome.storage.local.get("customSites");
    const ids = (await chrome.scripting.getRegisteredContentScripts()).map((script) => script.id);
    if (ids.length) await chrome.scripting.unregisterContentScripts({ ids });
    if (customSites.length) {
        await chrome.scripting.registerContentScripts(customSites.map((site) => ({
            id: site.id, matches: [site.page], js: ["collector.js"], persistAcrossSessions: true,
        })));
    }
}

chrome.runtime.onInstalled.addListener(() => {
    buildMenu();
    syncScripts().catch(() => {});
    syncFromTabs().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
    syncFromTabs().catch(() => {});
});
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.customSites) buildMenu();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== "collect") return;
    const text = await capture(info.srcUrl, info.linkUrl, info.pageUrl);
    try {
        await chrome.tabs.sendMessage(tab.id, { type: "feedback", text });
    } catch {
        await badge(tab.id, "!", text);
    }
});
