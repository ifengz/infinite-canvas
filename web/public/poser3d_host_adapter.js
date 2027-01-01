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
            // Auto-sync renders a helper-free frame straight onto the main canvas buffer;
            // redraw the editor view after sync so our 4 IK handles stay visible without flicker.
            if (document.documentElement.classList.contains("canvas-simple-ui")) {
                setTimeout(function () {
                    ensureSimplePoseMode();
                    if (window.Poser3DRequestRender) window.Poser3DRequestRender("canvas-after-sync");
                }, 60);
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

    // 默认用上游自带的 MakeHuman CC0 写实版人偶（灰模素体）替代平滑版。
    // 上游 Three r128 FileLoader 走 XMLHttpRequest 而非 fetch；两者共用 49 骨骨骼。
    var originalXhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
        var args = arguments;
        var raw = String(url || "");
        var pathname = "";
        try { pathname = new URL(raw, window.location.href).pathname; } catch (e) { /* ignore */ }
        if (pathname === "/poser3d_assets/characters/body_female.glb") {
            args[1] = raw.replace("body_female.glb", "body_female_realistic.glb");
        } else if (pathname === "/poser3d_assets/characters/body_male.glb") {
            args[1] = raw.replace("body_male.glb", "body_male_realistic.glb");
        }
        return originalXhrOpen.apply(this, args);
    };

    // Default to the Chinese simple UI immediately so pro panels never flash on open.
    document.documentElement.classList.add("canvas-simple-ui");
    var simpleMoveMode = false;

    function notifyUserInteract() {
        try { window.parent.postMessage({ type: "poser3d:user_interact" }, ORIGIN); } catch (e) { /* ignore */ }
    }

    function applyPresetByKey(key) {
        if (!window.SkeletonRig || typeof window.SkeletonRig.applyBuiltinPose !== "function") return false;
        window.SkeletonRig.applyBuiltinPose(key);
        return true;
    }

    function applyHandByName(name) {
        if (window.SkeletonRig && typeof window.SkeletonRig.applyHandPreset === "function") {
            window.SkeletonRig.applyHandPreset(name, "both");
        }
    }

    // In simple mode keep only 4 wrist/ankle IK handles visible (hide finger IK targets and
    // yellow bone dots) while keeping isSkelVisualEnabled=true so direct limb drag also works.
    // In whole-object move mode leave placement controls alone so users can reposition the figure.
    function ensureSimplePoseMode() {
        if (!document.documentElement.classList.contains("canvas-simple-ui")) return;
        var rig = window.SkeletonRig;
        if (!rig || typeof rig.captureBoneSnapshot !== "function") return;
        var changed = false;
        if (simpleMoveMode) {
            if (typeof rig.isIKEnabled === "function" && rig.isIKEnabled() && rig.setIKEnabled) { rig.setIKEnabled(false); changed = true; }
            if (typeof rig.isVisible === "function" && rig.isVisible() && rig.toggle) { rig.toggle(); changed = true; }
            if (changed && typeof window.Poser3DRequestRender === "function") window.Poser3DRequestRender("canvas-move-mode");
            return;
        }
        if (typeof rig.isVisible === "function" && !rig.isVisible() && typeof rig.show === "function") { rig.show(); changed = true; }
        if (typeof rig.isIKEnabled === "function" && !rig.isIKEnabled() && typeof rig.setIKEnabled === "function") { rig.setIKEnabled(true); changed = true; }
        var bones = rig.captureBoneSnapshot();
        if (!bones.length || !bones[0].bone) return;
        var root = bones[0].bone;
        while (root.parent) root = root.parent;
        var skelGroup = root.getObjectByName ? root.getObjectByName("__SkeletonRigOverlay__") : null;
        if (skelGroup && skelGroup.visible) { skelGroup.visible = false; changed = true; }
        var ikGroup = root.getObjectByName ? root.getObjectByName("__IKTargets__") : null;
        if (ikGroup && rig.isIKEnabled && rig.isIKEnabled()) {
            var anchors = [];
            bones.forEach(function (item) {
                if (/^hand_[lr]$|^foot_[lr]$/.test(item.bone.name)) {
                    var v = new THREE.Vector3();
                    item.bone.getWorldPosition(v);
                    anchors.push(v);
                }
            });
            if (anchors.length === 4) {
                var keepSet = new Set();
                ikGroup.children.forEach(function (mesh) {
                    var bestIdx = -1, bestD = 0.06;
                    for (var a = 0; a < anchors.length; a++) {
                        var d = anchors[a].distanceTo(mesh.position);
                        if (d < bestD) { bestD = d; bestIdx = a; }
                    }
                    mesh.userData.canvasAnchorIdx = bestIdx;
                });
                anchors.forEach(function (_, idx) {
                    var closest = null, closestD = Infinity;
                    ikGroup.children.forEach(function (mesh) {
                        if (mesh.userData.canvasAnchorIdx !== idx) return;
                        var d = anchors[idx].distanceTo(mesh.position);
                        if (d < closestD) { closestD = d; closest = mesh; }
                    });
                    if (closest) keepSet.add(closest);
                });
                if (keepSet.size === 4) {
                    ikGroup.children.forEach(function (mesh) {
                        var want = keepSet.has(mesh);
                        if (mesh.visible !== want) { mesh.visible = want; changed = true; }
                    });
                }
            }
        }
        if (changed && typeof window.Poser3DRequestRender === "function") window.Poser3DRequestRender("canvas-simple-handles");
    }

    function buildSimpleUi() {
        if (document.getElementById("canvas-simple-root")) return;

        var POSES = [
            ["A-Pose / Relaxed", "自然放松"], ["Attention", "立正"],
            ["Walking", "走路"], ["Running", "跑步"],
            ["Lunge", "弓步"], ["Crouching", "蹲下"],
            ["Seated", "坐姿"], ["Kneeling", "跪姿"],
            ["Floor Sit / Cross-Legged", "盘腿坐"], ["Lying on Back", "平躺"],
            ["Lying Prone", "趴卧"], ["Lying on Side", "侧躺"],
            ["Waving", "挥手"], ["Pointing Forward", "指向前"],
            ["Arms Raised", "举手"], ["Hands on Hips", "叉腰"],
            ["Guard / Boxing", "拳击"], ["Dance / Contrapposto", "跳舞"],
            ["Swimming", "游泳"],
        ];
        var HANDS = [["Open", "张开"], ["Relaxed", "放松"], ["Fist", "握拳"], ["Peace", "剪刀"], ["OK", "OK"], ["Thumbs Up", "点赞"]];
        var VIEWS = [["front", "正面"], ["three_quarter", "45°"], ["left", "侧面"], ["back", "背面"]];
        // Notify parent on direct 3D interaction so a late IndexedDB restore never clobbers it.
        document.addEventListener("pointerdown", function (event) {
            if (event.target && event.target.tagName === "CANVAS") notifyUserInteract();
        }, true);

        var css = document.createElement("style");
        css.textContent = [
            "html.canvas-simple-ui .brand-chip,html.canvas-simple-ui #scene-panel-toggle,",
            "html.canvas-simple-ui #scene-panel,html.canvas-simple-ui #pose-library-panel,",
            "html.canvas-simple-ui #bone-control-panel,html.canvas-simple-ui #skeleton-badge,",
            "html.canvas-simple-ui #bone-label,html.canvas-simple-ui #layout-adjuster,",
            "html.canvas-simple-ui .lens-panel,html.canvas-simple-ui #bottom-dock,",
            "html.canvas-simple-ui .camera-hud{display:none!important}",
            "#canvas-simple-root{position:fixed;inset:0;pointer-events:none;z-index:40;font-family:var(--font-main,system-ui,sans-serif);color:var(--text-primary)}",
            "#canvas-simple-root .cs-panel{position:absolute;left:12px;top:12px;width:210px;max-height:calc(100% - 76px);display:flex;flex-direction:column;background:var(--panel-bg);border:1px solid var(--border-color);border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.22);pointer-events:auto;overflow:hidden}",
            "#canvas-simple-root .cs-head{display:flex;align-items:center;justify-content:space-between;padding:9px 12px;font-size:13px;font-weight:600;border-bottom:1px solid var(--border-color);cursor:pointer;user-select:none}",
            "#canvas-simple-root .cs-head-toggle{font-size:12px;font-weight:400;color:var(--text-secondary)}",
            "#canvas-simple-root .cs-scroll{padding:9px 10px;overflow-y:auto}",
            "#canvas-simple-root.cs-folded .cs-scroll{display:none}",
            "#canvas-simple-root.cs-folded .cs-head{border-bottom:0}",
            "html:not(.canvas-simple-ui) #canvas-simple-root .cs-panel,html:not(.canvas-simple-ui) #canvas-simple-root .cs-bar,html:not(.canvas-simple-ui) #canvas-simple-root .cs-hint{display:none!important}",
            "#canvas-simple-root .cs-label{font-size:11px;color:var(--text-secondary);margin:8px 2px 6px}",
            "#canvas-simple-root .cs-label:first-child{margin-top:0}",
            "#canvas-simple-root .cs-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}",
            "#canvas-simple-root .cs-grid-3{grid-template-columns:1fr 1fr 1fr}",
            "#canvas-simple-root .cs-row{display:flex;gap:6px;margin-top:8px}",
            "#canvas-simple-root .cs-btn{appearance:none;border:1px solid var(--border-color);background:var(--surface-1);color:var(--text-primary);border-radius:6px;padding:6px 4px;font-size:12px;line-height:1.2;cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s}",
            "#canvas-simple-root .cs-btn:hover{border-color:var(--accent);background:var(--surface-2)}",
            "#canvas-simple-root .cs-btn.cs-on{background:var(--accent);border-color:var(--accent);color:var(--accent-fg)}",
            "#canvas-simple-root .cs-grow{flex:1}",
            "#canvas-simple-root .cs-select{width:100%;padding:5px 6px;border-radius:6px;background:var(--field-bg);color:var(--field-fg);border:1px solid var(--border-color);font-size:12px;outline:none}",
            "#canvas-simple-root .cs-bar{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;padding:6px 10px;background:var(--panel-bg);border:1px solid var(--border-color);border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.2);pointer-events:auto;white-space:nowrap}",
            "#canvas-simple-root .cs-turn{display:flex;align-items:center;gap:4px;margin:0 4px;font-size:12px;color:var(--text-secondary)}",
            "#canvas-simple-root .cs-turn input{width:88px;accent-color:var(--accent)}",
            "#canvas-simple-root .cs-turn-val{width:32px;text-align:right;font-variant-numeric:tabular-nums;color:var(--text-primary)}",
            "#canvas-simple-root .cs-sep{width:1px;height:18px;background:var(--border-color);margin:0 2px}",
            "#canvas-simple-root .cs-hint{position:absolute;top:12px;left:234px;padding:5px 11px;border-radius:999px;background:var(--panel-bg);border:1px solid var(--border-color);font-size:12px;color:var(--text-secondary);opacity:.92}",
            "#canvas-simple-root .cs-pro{position:absolute;top:12px;right:88px;padding:6px 12px;pointer-events:auto;background:var(--panel-bg)}",
        ].join("");
        document.head.appendChild(css);

        var root = document.createElement("div");
        root.id = "canvas-simple-root";
        // Keep pointer events inside our panels from triggering 3D canvas gestures.
        ["pointerdown", "mousedown", "wheel", "keydown"].forEach(function (type) {
            root.addEventListener(type, function (event) { event.stopPropagation(); });
        });

        var panel = document.createElement("div");
        panel.className = "cs-panel";
        var head = document.createElement("div");
        head.className = "cs-head";
        head.innerHTML = '<span>一键摆姿势</span><span class="cs-head-toggle">收起 ▾</span>';
        head.addEventListener("click", function () {
            var folded = root.classList.toggle("cs-folded");
            head.querySelector(".cs-head-toggle").textContent = folded ? "展开 ▸" : "收起 ▾";
        });
        panel.appendChild(head);

        var scroll = document.createElement("div");
        scroll.className = "cs-scroll";

        function addLabel(text) {
            var el = document.createElement("div");
            el.className = "cs-label";
            el.textContent = text;
            scroll.appendChild(el);
        }
        function makeBtn(text, onClick, parent) {
            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "cs-btn";
            btn.textContent = text;
            btn.addEventListener("click", onClick);
            parent.appendChild(btn);
            return btn;
        }

        addLabel("一键姿势（点完可拖蓝球微调）");
        var poseGrid = document.createElement("div");
        poseGrid.className = "cs-grid";
        poseGrid.id = "cs-pose-grid";
        scroll.appendChild(poseGrid);
        var activeBtn = null;
        POSES.forEach(function (pair) {
            var btn = makeBtn(pair[1], function () {
                notifyUserInteract();
                if (applyPresetByKey(pair[0])) {
                    if (activeBtn) activeBtn.classList.remove("cs-on");
                    activeBtn = btn;
                    btn.classList.add("cs-on");
                }
            }, poseGrid);
            btn.dataset.poseKey = pair[0];
        });

        var row = document.createElement("div");
        row.className = "cs-row";
        makeBtn("镜像左右", function () {
            notifyUserInteract();
            if (window.SkeletonRig?.mirrorPose) window.SkeletonRig.mirrorPose();
        }, row).classList.add("cs-grow");
        makeBtn("重置站姿", function () {
            notifyUserInteract();
            if (applyPresetByKey("A-Pose / Relaxed") && activeBtn) { activeBtn.classList.remove("cs-on"); activeBtn = null; }
        }, row).classList.add("cs-grow");
        scroll.appendChild(row);

        addLabel("手部动作（双手一起）");
        var handGrid = document.createElement("div");
        handGrid.className = "cs-grid cs-grid-3";
        scroll.appendChild(handGrid);
        HANDS.forEach(function (pair) {
            makeBtn(pair[1], function () { notifyUserInteract(); applyHandByName(pair[0]); }, handGrid);
        });

        addLabel("人偶素体");
        var bodySel = document.createElement("select");
        bodySel.className = "cs-select";
        bodySel.id = "cs-body-select";
        [["female", "女模（写实灰模）"], ["male", "男模（写实灰模）"], ["child", "儿童模型"]].forEach(function (item) {
            var opt = document.createElement("option");
            opt.value = item[0];
            opt.textContent = item[1];
            bodySel.appendChild(opt);
        });
        var upstreamBody = document.getElementById("body-selector");
        if (upstreamBody) {
            var syncBody = function () {
                if (bodySel.querySelector('option[value="' + upstreamBody.value + '"]')) bodySel.value = upstreamBody.value;
            };
            upstreamBody.addEventListener("change", syncBody);
            syncBody();
        }
        bodySel.addEventListener("change", function () {
            notifyUserInteract();
            if (!upstreamBody) return;
            upstreamBody.value = bodySel.value;
            upstreamBody.dispatchEvent(new Event("change"));
        });
        scroll.appendChild(bodySel);
        panel.appendChild(scroll);

        var hint = document.createElement("div");
        hint.className = "cs-hint";
        hint.textContent = "拖手腕/脚腕蓝球摆手脚 · 拖身体也可微调 · 拖空白转视角";

        var bar = document.createElement("div");
        bar.className = "cs-bar";
        VIEWS.forEach(function (pair) {
            makeBtn(pair[1], function () {
                notifyUserInteract();
                window.Poser3DCameraViews?.snapView?.(pair[0]);
            }, bar);
        });
        var sep1 = document.createElement("span");
        sep1.className = "cs-sep";
        bar.appendChild(sep1);

        var turn = document.createElement("div");
        turn.className = "cs-turn";
        turn.innerHTML = '<span>转身</span><input type="range" min="-180" max="180" step="1" value="0" aria-label="人物转身"><span class="cs-turn-val">0°</span>';
        var turnInput = turn.querySelector("input");
        var turnVal = turn.querySelector(".cs-turn-val");
        var facingSlider = document.getElementById("object-facing-slider");
        function syncTurnFromUpstream() {
            if (!facingSlider) return;
            var value = String(facingSlider.value || "0");
            if (turnInput.value !== value) turnInput.value = value;
            var label = Math.round(Number(value) || 0) + "°";
            if (turnVal.textContent !== label) turnVal.textContent = label;
        }
        turnInput.addEventListener("input", function () {
            turnVal.textContent = Math.round(Number(turnInput.value) || 0) + "°";
            if (facingSlider) { facingSlider.value = turnInput.value; facingSlider.dispatchEvent(new Event("input", { bubbles: true })); }
        });
        if (facingSlider) {
            facingSlider.addEventListener("input", syncTurnFromUpstream);
            facingSlider.addEventListener("change", syncTurnFromUpstream);
            setInterval(syncTurnFromUpstream, 1000);
        }
        bar.appendChild(turn);

        var sep2 = document.createElement("span");
        sep2.className = "cs-sep";
        bar.appendChild(sep2);
        makeBtn("撤销", function () { notifyUserInteract(); document.getElementById("btn-undo")?.click(); }, bar);
        var moveBtn = makeBtn("移动位置", function () {
            simpleMoveMode = !simpleMoveMode;
            moveBtn.classList.toggle("cs-on", simpleMoveMode);
            hint.textContent = simpleMoveMode ? "直接拖动小人身体移动站位 · 拖空白转视角" : "拖手腕/脚腕蓝球摆手脚 · 拖身体也可微调 · 拖空白转视角";
            var rig = window.SkeletonRig;
            if (!rig) return;
            if (!simpleMoveMode && rig.show) { rig.show(); ensureSimplePoseMode(); }
            if (window.Poser3DRequestRender) window.Poser3DRequestRender("canvas-move-toggle");
        }, bar);
        moveBtn.id = "cs-move-toggle";

        var proBtn = makeBtn("高级面板", function () {
            var simple = document.documentElement.classList.toggle("canvas-simple-ui");
            proBtn.textContent = simple ? "高级面板" : "简洁模式";
        }, root);
        proBtn.classList.add("cs-pro");
        proBtn.id = "cs-pro-toggle";

        root.appendChild(panel);
        root.appendChild(hint);
        root.appendChild(bar);
        document.body.appendChild(root);

        // Mark pose buttons ready once character loaded, and keep IK handles on in simple mode.
        var tries = 0;
        var timer = setInterval(function () {
            tries += 1;
            ensureSimplePoseMode();
            if (poseGrid.dataset.ready !== "1" && document.querySelector("#plp-pose-list li.plp-builtin-pose")) {
                poseGrid.dataset.ready = "1";
            }
            if (tries > 240) clearInterval(timer);
        }, 1000);
    }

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
        var bodySelector = document.querySelector("#body-selector");
        if (bodySelector) {
            var female = bodySelector.querySelector('option[value="female"]');
            if (female) female.textContent = "Female realistic";
            var male = bodySelector.querySelector('option[value="male"]');
            if (male) male.textContent = "Male realistic";
            for (const value of ["female_realistic", "male_realistic"]) {
                var duplicate = bodySelector.querySelector('option[value="' + value + '"]');
                if (duplicate) duplicate.hidden = true;
            }
        }
        buildSimpleUi();
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", applyHostUi);
    else applyHostUi();
})();
