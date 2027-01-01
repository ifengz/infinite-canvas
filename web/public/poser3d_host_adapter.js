/* Host adapter for bundled 3D Poser (theCosmicCrafter/ComfyUI-Poser3D, Apache-2.0).
   Loaded before upstream scripts; upstream files stay untouched.
   Bridges /Poser3D requests to the canvas parent and skips ComfyUI-only work. */
(function () {
    "use strict";

    var ORIGIN = window.location.origin;

    // Skip the ComfyUI quick-start overlay on first open.
    try { localStorage.setItem("poser3d_quickstart_seen_v1", "1"); } catch (e) { /* storage may be unavailable */ }

    // Route A only needs the plain render: return null from control-pack capture so auto-sync
    // no longer renders 8 control passes at 1024x1024 on every pose change (upstream buildSendReport(null) is supported).
    var controlPasses = null;
    try {
        Object.defineProperty(window, "Poser3DControlPasses", {
            configurable: true,
            get: function () { return controlPasses; },
            set: function (value) {
                if (value && typeof value === "object") {
                    try { value.capture = function () { return null; }; } catch (e) { /* ignore */ }
                }
                controlPasses = value;
            },
        });
    } catch (e) { /* ignore */ }

    function jsonResponse(body, status) {
        return new Response(JSON.stringify(body), {
            status: status || 200,
            headers: { "Content-Type": "application/json" },
        });
    }

    var originalFetch = window.fetch ? window.fetch.bind(window) : null;
    window.fetch = function (input, init) {
        var url = typeof input === "string" ? input : (input && input.url) || "";
        var parsed = null;
        try { parsed = new URL(url, window.location.href); } catch (e) { /* ignore */ }
        var path = parsed ? parsed.pathname : "";

        if (path === "/Poser3D" && (!init || !init.method || String(init.method).toUpperCase() === "POST")) {
            var body = null;
            try { body = typeof init.body === "string" ? JSON.parse(init.body) : null; } catch (e) { /* ignore */ }
            if (body && typeof body.image_base64 === "string") {
                try {
                    window.parent.postMessage({
                        type: "canvas:poser3d-sync",
                        payload: { image: body.image_base64, scene: body.scene || null },
                    }, ORIGIN);
                } catch (e) { /* ignore */ }
            }
            return Promise.resolve(jsonResponse({ status: "success", message: "synced to canvas host" }));
        }
        if (path === "/Poser3D/GLBStatus") return Promise.resolve(jsonResponse({ exists: false }));
        if (path.indexOf("/Poser3D") === 0) {
            return Promise.resolve(jsonResponse({ status: "error", message: "当前画布环境未启用该功能" }, 503));
        }
        if (!originalFetch) return Promise.reject(new Error("fetch unavailable"));
        return originalFetch(input, init);
    };

    function applyHostUi() {
        var style = document.createElement("style");
        style.id = "canvas-poser3d-host-style";
        style.textContent = [
            "#btn-quickstart,#btn-popout-window,#popout-link-badge,#quickstart-overlay,",
            "#btn-send-memory,#btn-check-send,#btn-generate,#btn-save-input,",
            "#btn-photo-pose,#btn-seq-export,#btn-add-scene-object,#btn-capture-turntable,#btn-load,",
            "#send-report-panel,.autosync-toggle{display:none!important}",
        ].join("");
        (document.head || document.documentElement).appendChild(style);
        var logo = document.querySelector(".brand-chip .logo");
        if (logo) logo.textContent = "摆姿势";
        var subtitle = document.querySelector(".brand-chip .subtitle");
        if (subtitle) subtitle.textContent = "拖动小人手脚摆姿势，再生成图片";
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", applyHostUi);
    else applyHostUi();
})();
