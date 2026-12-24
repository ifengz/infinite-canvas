const manifest = chrome.runtime.getManifest();
const builtin = [...manifest.content_scripts[0].matches, ...manifest.host_permissions];
const form = document.getElementById("form");
const msg = document.getElementById("msg");
const list = document.getElementById("list");

function say(text) {
    msg.textContent = text;
}

function domainOf(pattern) {
    return pattern.replace(/^https:\/\/(\*\.)?/, "").replace(/\/.*$/, "");
}

function hostOf(value) {
    return value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^\*\./, "").replace(/\/.*$/, "").replace(/^www\./, "");
}

function patternOf(host) {
    return `https://*.${host}/*`;
}

async function customSites() {
    const { customSites = [] } = await chrome.storage.local.get("customSites");
    return customSites;
}

async function render() {
    const sites = await customSites();
    list.replaceChildren(...sites.map((site) => {
        const item = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = site.imageHost && site.imageHost !== site.host ? `${site.host}（图片：${site.imageHost}）` : site.host;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "danger";
        remove.textContent = "删除";
        remove.addEventListener("click", () => drop(site));
        item.append(name, remove);
        return item;
    }));
}

form.addEventListener("submit", (event) => {
    event.preventDefault();
    const host = hostOf(document.getElementById("site").value);
    const imageHost = hostOf(document.getElementById("image").value) || host;
    const valid = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
    if (!valid.test(host) || !valid.test(imageHost)) return say("请输入正确的域名，例如 dribbble.com");
    if (builtin.some((pattern) => domainOf(pattern) === host)) return say("该站点已内置，无需添加");
    const page = patternOf(host);
    const image = patternOf(imageHost);
    // 权限申请必须在点击事件里同步发起
    chrome.permissions.request({ origins: [...new Set([page, image])] }).then(async (granted) => {
        if (!granted) return say("未授予该域名的访问权限，无法添加");
        const sites = await customSites();
        if (sites.some((site) => site.host === host)) return say("该站点已添加");
        const site = { id: `custom-${Date.now()}`, host, imageHost, page, image };
        try {
            await chrome.scripting.registerContentScripts([{ id: site.id, matches: [page], js: ["collector.js"], persistAcrossSessions: true }]);
        } catch {
            return say("注册采集脚本失败，请重新加载扩展后再试");
        }
        await chrome.storage.local.set({ customSites: [...sites, site] });
        form.reset();
        say(`已添加 ${host}，刷新该网站页面后即可采集`);
        render();
    }).catch(() => say("添加失败，请重试"));
});

async function drop(site) {
    const sites = await customSites();
    const rest = sites.filter((item) => item.id !== site.id);
    await chrome.scripting.unregisterContentScripts({ ids: [site.id] }).catch(() => {});
    const keep = new Set([...builtin, ...rest.flatMap((item) => [item.page, item.image])].map(domainOf));
    const origins = [...new Set([site.page, site.image])].filter((origin) => !keep.has(domainOf(origin)));
    if (origins.length) await chrome.permissions.remove({ origins }).catch(() => {});
    await chrome.storage.local.set({ customSites: rest });
    say(`已删除 ${site.host}`);
    render();
}

const canvasForm = document.getElementById("canvasForm");
const canvasInput = document.getElementById("canvas");
chrome.storage.local.get("canvasOrigin").then(({ canvasOrigin = "" }) => { canvasInput.value = canvasOrigin; });

canvasForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const raw = canvasInput.value.trim();
    if (!raw) {
        await chrome.storage.local.remove("canvasOrigin");
        return say("已清除画布地址，只信任内网 IP 和 localhost");
    }
    let origin = "";
    try {
        origin = new URL(raw).origin;
    } catch {}
    if (!/^https?:\/\//.test(origin)) return say("请输入正确的画布地址，例如 https://huabu.example.com");
    await chrome.storage.local.set({ canvasOrigin: origin });
    canvasInput.value = origin;
    say(`已保存画布地址：${origin}`);
});

render();
