import assert from "node:assert/strict";
import test from "node:test";
import axios from "axios";
import { fetchUserConfig } from "@/services/api/user-config";
import { channelIdForActiveModel, defaultConfig, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType } from "../types";
import { canvasDesignerImageConfig, canvasModelConfig, canvasPromptModelConfig, sameWorkflow, saveCanvasDefault, toolbarModelTarget } from "./canvas-model-selection";

const imageModel = "gpt-image-2.6";
const config: AiConfig = {
    ...defaultConfig, channelMode: "remote", imageModel, imageChannelId: "old", textModel: "deepseek-chat", textChannelId: "old",
    publicChannels: [
        { id: "old", models: ["gpt-image-2", "deepseek-chat"] },
        { id: "new", models: [imageModel, "gpt-4o"] },
        { id: "workflow", protocol: "comfyui", models: [imageModel] },
        { id: "wrong-kind", models: [imageModel], modelCapabilities: { [imageModel]: "video" } },
    ],
};

test("designer images follow the canvas unless a usable remote override is selected", () => {
    const canvas: AiConfig = {
        ...config, imageModel: "gpt-image-2", agentImageModel: imageModel,
        imageWorkflowRef: { scope: "system", kind: "workflow", channelId: "workflow", workflowId: "one" },
        publicChannels: [{ id: "disabled", enabled: false, models: [imageModel] }, ...config.publicChannels],
    };
    const designer = canvasDesignerImageConfig(canvas);
    assert.equal(designer.imageWorkflowRef, undefined);
    assert.equal(canvasModelConfig(designer, "image").model, imageModel);
    assert.equal(designer.imageChannelId, "new");
    assert.equal(canvasModelConfig(canvas, "image").model, "gpt-image-2");
    for (const agentImageModel of ["", "deepseek-chat", "missing"]) {
        const cleared = { ...canvas, agentImageModel };
        assert.equal(canvasDesignerImageConfig(cleared), cleared);
    }
    const local = { ...canvas, channelMode: "local" as const };
    assert.equal(canvasDesignerImageConfig(local), local);
    const duplicate = { ...canvas, imageChannelId: "other", publicChannels: [...canvas.publicChannels, { id: "other", models: [imageModel] }] };
    assert.equal(canvasDesignerImageConfig(duplicate).imageChannelId, "other");
});

test("missing or incompatible channel resolves to the only valid request route", () => {
    for (const imageChannelId of ["", "old", "wrong-kind", "missing"]) {
        const routed = canvasModelConfig({ ...config, imageChannelId }, "image");
        assert.equal(routed.imageChannelId, "new");
        assert.equal(channelIdForActiveModel(routed), "new");
    }
    assert.equal(canvasModelConfig(config, "image", { model: "unavailable" }).activeChannelId, "");
});

test("duplicate model requires a valid channel and respects the node over the default", () => {
    const duplicate = { ...config, publicChannels: [...config.publicChannels, { id: "other", models: [imageModel] }] };
    const unresolved = canvasModelConfig(duplicate, "image");
    assert.equal(unresolved.activeChannelId, "");
    assert.equal(unresolved.imageChannelId, "");
    const selected = canvasModelConfig({ ...duplicate, imageChannelId: "other" }, "image", { channelId: "new" });
    assert.equal(channelIdForActiveModel(selected), "new");
});

test("assistant toolbar never targets a text or configuration node", () => {
    const image = { id: "image", type: CanvasNodeType.Image, title: "", position: { x: 0, y: 0 }, width: 200, height: 200 };
    assert.equal(toolbarModelTarget("image", image), image);
    assert.equal(toolbarModelTarget("video", image), undefined);
    assert.equal(toolbarModelTarget("text", { ...image, type: CanvasNodeType.Text }), undefined);
    assert.equal(toolbarModelTarget("text", { ...image, type: CanvasNodeType.Config, metadata: { generationMode: "text" } }), undefined);
});

test("workflow identity includes scope, channel and kind, not JSON key order", () => {
    const ref = { scope: "personal", kind: "app", channelId: "one", workflowId: "workflow" } as const;
    assert.ok(sameWorkflow(ref, { workflowId: "workflow", channelId: "one", kind: "app", scope: "personal" }));
    assert.ok(!sameWorkflow(ref, { ...ref, scope: "system" }));
    assert.ok(!sameWorkflow(ref, { ...ref, channelId: "other" }));
    assert.ok(!sameWorkflow(ref, { ...ref, kind: "workflow" }));
});

test("text node overrides stay separate from creative assistant defaults", () => {
    const node = canvasModelConfig(config, "text", { model: "gpt-4o", channelId: "new" });
    const assistant = canvasModelConfig(config, "text");
    assert.deepEqual([node.model, node.activeChannelId], ["gpt-4o", "new"]);
    assert.deepEqual([assistant.model, assistant.activeChannelId], ["deepseek-chat", "old"]);
});

test("prompt optimization uses promptModel when selectable and falls back to textModel otherwise", () => {
    const remote = { ...config, models: ["gpt-image-2", "gpt-image-2.6", "deepseek-chat", "gpt-4o"] };
    assert.equal(canvasPromptModelConfig({ ...remote, promptModel: "gpt-4o" }).model, "gpt-4o");
    assert.equal(canvasPromptModelConfig({ ...remote, promptModel: "gpt-4o" }).activeChannelId, "new");
    assert.equal(canvasPromptModelConfig({ ...remote, promptModel: "gpt-image-2" }).model, "deepseek-chat");
    assert.equal(canvasPromptModelConfig(remote).model, "deepseek-chat");
    const disabledFirst = {
        ...remote,
        promptModel: "gpt-4o",
        textChannelId: "",
        publicChannels: [{ id: "off", enabled: false, models: ["gpt-4o"] }, { id: "on", models: ["gpt-4o"] }],
    };
    assert.equal(canvasPromptModelConfig(disabledFirst).activeChannelId, "on");
    const onlyDisabled = {
        ...remote,
        textModel: "gpt-4o",
        promptModel: "only-off",
        publicChannels: [{ id: "off", enabled: false, models: ["only-off"] }, { id: "on", models: ["gpt-4o"] }],
    };
    assert.deepEqual([canvasPromptModelConfig(onlyDisabled).model, canvasPromptModelConfig(onlyDisabled).activeChannelId], ["gpt-4o", "on"]);
});

test("only concurrent startup reads for the same session share a request", async () => {
    const adapter = axios.defaults.adapter;
    let reads = 0;
    try {
        axios.defaults.adapter = async (request) => {
            const revision = ++reads;
            return { status: 200, statusText: "OK", headers: {}, config: request, data: { code: revision === 4 ? 1 : 0, msg: "读取失败", data: { modelConfig: { imageModel: String(revision) } } } };
        };
        const first = fetchUserConfig("first", "startup");
        const same = fetchUserConfig("first", "startup");
        const explicit = fetchUserConfig("first");
        const other = fetchUserConfig("second", "startup");
        const results = await Promise.all([first, same, explicit, other]);
        assert.deepEqual(results.map((result) => result.modelConfig?.imageModel), ["1", "1", "2", "3"]);
        await assert.rejects(fetchUserConfig("second", "startup"), /读取失败/);
        assert.equal((await fetchUserConfig("second", "startup")).modelConfig?.imageModel, "5");
    } finally {
        axios.defaults.adapter = adapter;
    }
});

test("default save preserves account fields, clears old workflow and rejects failed or stale writes", async () => {
    const adapter = axios.defaults.adapter;
    const originalUser = useUserStore.getState();
    const originalConfig = useConfigStore.getState().config;
    const extras = { workflowChannels: [{ id: "keep" }], channelTranslations: [{ id: "keep" }], videoModel: "other" };
    let account = { ...extras, imageWorkflowRef: { scope: "personal", channelId: "workflow", kind: "app", workflowId: "one" } };
    let result = "save";
    const choice = { model: imageModel, channelId: "new" };
    try {
        useUserStore.setState({ token: "test", user: { id: "test", role: "user", username: "test", displayName: "", avatarUrl: "", credits: 0, createdAt: "", updatedAt: "" } });
        useConfigStore.setState({ config: { ...config, workflowSyncTouched: true, apiKey: "local-only" } });
        axios.defaults.adapter = async (request) => {
            if (request.method === "post") {
                assert.equal(request.url, "/api/v1/user-config/model");
                if (result === "save") account = JSON.parse(request.data).config;
                if (result === "switch") useUserStore.setState({ token: "different" });
            }
            return { status: 200, statusText: "OK", headers: {}, config: request, data: { code: result === "fail" && request.method === "post" ? 1 : 0, msg: "写入失败", data: { modelConfig: account } } };
        };
        await saveCanvasDefault("image", choice);
        assert.deepEqual(account, { ...extras, imageModel, imageChannelId: "new" });
        const saved = useConfigStore.getState().config;
        assert.equal(saved.imageChannelId, "new");
        assert.equal(saved.apiKey, "local-only");
        for (result of ["fail", "unchanged", "switch"]) {
            await assert.rejects(saveCanvasDefault("image", { model: "gpt-image-2", channelId: "old" }), /写入失败|账号未确认|账号已切换/);
            assert.equal(useConfigStore.getState().config, saved);
        }
    } finally {
        axios.defaults.adapter = adapter;
        useConfigStore.setState({ config: originalConfig });
        useUserStore.setState(originalUser);
    }
});
