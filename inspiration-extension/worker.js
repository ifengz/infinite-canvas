const manifest = chrome.runtime.getManifest();
const sites = manifest.content_scripts[0].matches;
const reconnect = "请在已登录的画布页点击扩展连接";
const limit = 32 * 1024 * 1024;
let connectionAttempt = 0;
let pending = Promise.resolve();

function permitted(value, patterns) {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    return patterns.some((pattern) => {
        const domain = new URL(pattern).hostname.slice(2);
        return url.hostname === domain || url.hostname.endsWith(`.${domain}`);
    });
}

function withoutParams(value) {
    const url = new URL(value);
    return url.origin + url.pathname;
}

function deliver(origin, payload) {
    if (location.origin !== origin || !/^\/canvas\/[^/]+\/?$/.test(location.pathname)) return null;
    return new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel();
        const timer = setTimeout(() => {
            port1.close();
            resolve(payload.connect ? null : { error: "尚未确认保存，请先查看画布灵感库" });
        }, payload.connect ? 2500 : 30000);
        port1.onmessage = (event) => {
            clearTimeout(timer);
            port1.close();
            resolve(event.data);
        };
        window.postMessage({ type: "canvas:inspiration", ...payload }, origin, [port2]);
    });
}

async function badge(tabId, text, title) {
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setTitle({ tabId, title });
}

chrome.action.onClicked.addListener(async (tab) => {
    const attempt = ++connectionAttempt;
    try {
        await chrome.storage.session.remove("receiver");
        const origin = new URL(tab.url).origin;
        const [reply] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: deliver, args: [origin, { connect: true }] });
        if (attempt !== connectionAttempt) return;
        if (!reply?.result?.session || !reply.documentId) throw new Error(reconnect);
        await chrome.storage.session.set({ receiver: { tabId: tab.id, documentId: reply.documentId, origin, session: reply.result.session } });
        await badge(tab.id, "OK", "已连接当前画布");
    } catch {
        await badge(tab.id, "!", reconnect);
    }
});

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

async function collect(image, link, page, attempt) {
    if (attempt !== connectionAttempt) return reconnect;
    if (!permitted(page, sites) || !permitted(image, manifest.host_permissions)) return "暂不支持这张图片，请手动导入";
    const { receiver } = await chrome.storage.session.get("receiver");
    if (!receiver || attempt !== connectionAttempt) return reconnect;
    const { tabId, documentId, origin, session } = receiver;
    const sourceUrl = withoutParams(link && permitted(link, sites) ? link : page);
    const base64 = await readImage(image);
    const { receiver: current } = await chrome.storage.session.get("receiver");
    if (attempt !== connectionAttempt || current?.documentId !== documentId || current.session !== session) return reconnect;
    try {
        const [reply] = await chrome.scripting.executeScript({
            target: { tabId, documentIds: [documentId] }, func: deliver,
            args: [origin, { session, base64, sourceUrl, sourceImageUrl: withoutParams(image) }],
        });
        if (reply?.result?.error) return reply.result.error;
        if (typeof reply?.result?.saved === "boolean") return reply.result.saved ? "已采集到画布灵感" : "灵感中已有这张图";
    } catch {
        return reconnect;
    }
    return reconnect;
}

function capture(image, link, page) {
    const attempt = connectionAttempt;
    pending = pending.then(() => collect(image, link, page, attempt))
        .catch((error) => error?.message === "图片超过 32 MB" ? error.message : "无法读取图片，请复制后在灵感中粘贴");
    return pending;
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
    if (request?.type !== "collect" || sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
    capture(request.image, request.link, sender.url).then(respond);
    return true;
});

chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({ id: "collect", title: "采集到画布灵感", contexts: ["image"], documentUrlPatterns: sites });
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
