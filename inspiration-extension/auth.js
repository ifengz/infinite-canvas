// 在任意 http/https 页面检测画布登录 token（只认画布专用 localStorage 键），登录、换账号、退出时自动同步给后台
const authKey = "infinite-canvas-auth-token-v1";
let lastToken;

function reportToken() {
    let token = "";
    try {
        token = JSON.parse(localStorage.getItem(authKey) || "{}")?.state?.token || "";
    } catch {
        token = "";
    }
    if (token === lastToken) return;
    lastToken = token;
    try {
        chrome.runtime.sendMessage({ type: "canvasAuth", token })?.catch?.(() => {});
    } catch {
        // 扩展重新加载后旧页面里的脚本上下文失效，刷新页面即可恢复
    }
}

reportToken();
window.addEventListener("storage", (event) => {
    if (event.key === authKey || event.key === null) reportToken();
});
// SPA 内登录/换账号不会触发 storage 事件，低频比对一次避免漏掉
setInterval(reportToken, 3000);
