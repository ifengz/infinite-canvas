import assert from "node:assert/strict";
import test from "node:test";
import axios from "axios";
import { channelIdForActiveModel, defaultConfig, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType } from "../types";
import { canvasModelConfig, sameWorkflow, saveCanvasDefault, toolbarModelTarget } from "./canvas-model-selection";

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
