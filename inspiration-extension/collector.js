const button = document.createElement("button");
button.type = "button";
button.textContent = "＋ 采集";
button.title = "采集到画布灵感";
button.style.cssText = "all:initial;position:fixed;z-index:2147483647;background:#146356;color:white;border-radius:6px;padding:6px 10px;font:600 13px/18px system-ui;cursor:pointer;box-shadow:0 1px 5px #0003";
const toast = document.createElement("div");
toast.setAttribute("role", "status");
toast.style.cssText = "position:fixed;z-index:2147483647;bottom:32px;left:50%;transform:translateX(-50%);background:#202726;color:white;border-radius:8px;padding:10px 16px;font:14px/20px system-ui;pointer-events:none";
let current;
let timer;

function feedback(text) {
    clearTimeout(timer);
    toast.textContent = text;
    document.body.append(toast);
    timer = setTimeout(() => toast.remove(), 2600);
}

function hide() {
    current = null;
    button.remove();
}

function show(event) {
    if (!event.isTrusted || event.target === button) return;
    const image = document.elementsFromPoint(event.clientX, event.clientY).find((element) => element instanceof HTMLImageElement);
    if (!image?.currentSrc) return hide();
    const rect = image.getBoundingClientRect();
    const top = Math.max(0, rect.top);
    if (rect.width < 100 || rect.height < 90 || rect.bottom - top < 46) return hide();
    current = image;
    button.style.left = `${Math.max(8, rect.left + 8)}px`;
    button.style.top = `${top + 8}px`;
    if (!button.isConnected) document.body.append(button);
}
document.addEventListener("pointerover", show, true);
window.addEventListener("scroll", () => {
    if (!current) return;
    hide();
    document.addEventListener("pointermove", show, { once: true, capture: true });
}, true);
window.addEventListener("resize", hide);
document.addEventListener("pointerleave", hide);

button.addEventListener("click", async (event) => {
    if (!event.isTrusted || !current?.isConnected) return;
    event.stopPropagation();
    const image = current.currentSrc;
    const link = current.closest("a[href]")?.href;
    try {
        feedback("正在采集…");
        feedback(await chrome.runtime.sendMessage({ type: "collect", image, link }));
    } catch {
        feedback("插件已更新或断开，请刷新页面");
    }
});

chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "feedback") feedback(message.text);
});
