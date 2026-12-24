const list = document.getElementById("sites");
const statusEl = document.getElementById("status");

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function card(site) {
    return `<a class="card" href="${escapeHtml(site.url)}" target="_blank" rel="noreferrer">` +
        `<span class="icon"><span>${escapeHtml(site.name.slice(0, 1))}</span>${site.icon ? `<img src="${escapeHtml(site.icon)}" alt="">` : ""}</span>` +
        `<span class="text"><b>${escapeHtml(site.name)}</b><small>${escapeHtml(site.desc)}</small></span></a>`;
}

async function render() {
    const groups = new Map();
    for (const site of SITES) {
        if (!groups.has(site.category)) groups.set(site.category, []);
        groups.get(site.category).push(card(site));
    }
    let html = "";
    for (const [category, cards] of groups) html += `<h2>${escapeHtml(category)}</h2><div class="grid">${cards.join("")}</div>`;
    const { customSites = [] } = await chrome.storage.local.get("customSites");
    if (customSites.length) {
        html += `<h2>我的站点</h2><div class="grid">${customSites.map((site) => card({
            name: site.host,
            desc: site.imageHost && site.imageHost !== site.host ? `图片：${site.imageHost}` : "自定义站点",
            url: `https://${site.host}/`,
        })).join("")}</div>`;
    }
    list.innerHTML = html;
}

list.addEventListener("error", (event) => {
    if (event.target.tagName === "IMG") event.target.classList.add("broken");
}, true);

function setStatus(auth) {
    const ok = Boolean(auth?.origin);
    statusEl.textContent = ok ? `已登录画布：${auth.origin}` : "未检测到画布登录，请先在浏览器登录画布网站";
    statusEl.classList.toggle("ok", ok);
}

chrome.runtime.sendMessage({ type: "status", refresh: true }).then(setStatus, () => setStatus(null));
document.getElementById("settings").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
    window.close();
});
render();
