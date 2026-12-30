"use client";

import { CheckCircleOutlined, DeleteOutlined, DownOutlined, FormatPainterOutlined, LoadingOutlined, PlusOutlined, ReloadOutlined, RightOutlined, SaveOutlined, SearchOutlined } from "@ant-design/icons";
import { json } from "@codemirror/lang-json";
import { App, Button, Card, Checkbox, Col, Drawer, Dropdown, Empty, Flex, Form, Input, InputNumber, Modal, Row, Segmented, Select, Space, Switch, Table, Tabs, Tag, Typography } from "antd";
import dynamic from "next/dynamic";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { EditorView } from "@uiw/react-codemirror";

import { ChannelModelSelectorModal } from "@/components/channel-model-selector-modal";
import { ComfyUISettingsPanel } from "@/app/(admin)/admin/settings/components/comfyui-settings-panel";
import { videoResolutionOptions } from "@/components/video-settings-panel";
import type { WorkflowChannelSettings } from "@/components/workflow/workflow-channel-pane";
import { useAutoDLWorkflowNames } from "@/hooks/use-autodl-workflow";
import { DESKTOP_LAYERS, isLayerDecompositionModel } from "@/lib/kie-models";
import { isWorkflowProtocol, modelChannelApiKeyUrls, modelChannelDefaultBaseUrls, modelChannelProtocolOptions } from "@/lib/model-channel";
import { startTokenDanceOAuth } from "@/lib/tokendance-oauth";
import { fetchAdminSettings, fetchChannelModels, measureAdminStorageProvider, saveAdminSettings, saveModelCapabilities, testChannelModel, type AdminModelChannel, type AdminModelCost, type AdminSettings, type AdminStorageProvider } from "@/services/api/admin";
import { clearStorageConfigCache as clearMediaStorageConfigCache } from "@/services/file-storage";
import { clearStorageConfigCache as clearImageStorageConfigCache } from "@/services/image-storage";
import { useUserStore } from "@/stores/use-user-store";
import { filterChannelModelsByCapability, modelMatchesCapability, useConfigStore, type ModelCapabilities, type ModelCapability } from "@/stores/use-config-store";

const CodeMirror = dynamic(() => import("@uiw/react-codemirror"), { ssr: false });
const WorkflowChannelPane = dynamic(() => import("@/components/workflow/workflow-channel-pane").then((module) => module.WorkflowChannelPane), { ssr: false });
const jsonEditorTheme = EditorView.theme({
    "&": { backgroundColor: "var(--ant-color-bg-container)", color: "var(--ant-color-text)" },
    ".cm-content": { caretColor: "var(--ant-color-text)", padding: "12px 0" },
    ".cm-line": { padding: "0 18px" },
    ".cm-gutters": { backgroundColor: "var(--ant-color-fill-quaternary)", borderRight: "1px solid var(--ant-color-border)", color: "var(--ant-color-text-tertiary)" },
    ".cm-activeLine": { backgroundColor: "var(--ant-color-fill-quaternary)" },
    ".cm-activeLineGutter": { backgroundColor: "var(--ant-color-fill-quaternary)", color: "var(--ant-color-text)" },
    ".cm-cursor": { borderLeftColor: "var(--ant-color-text)" },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--ant-control-item-bg-active)" },
    ".cm-foldPlaceholder": { backgroundColor: "var(--ant-color-fill-quaternary)", border: "1px solid var(--ant-color-border)", color: "var(--ant-color-text-tertiary)" },
    "&.cm-focused": { outline: "none" },
});

const emptySettings: AdminSettings = {
    public: {
        modelChannel: {
            availableModels: [],
            visionModels: [],
            availableWorkflows: [],
            modelCosts: [],
            modelPrices: [],
            channels: [],
            defaultModel: "",
            defaultImageModel: "",
            defaultVideoModel: "",
            defaultTextModel: "",
            defaultLayerModel: "",
            defaultAgentModel: "",
            defaultAgentFallbackModel: "",
            defaultAgentImageModel: "",
            defaultPromptModel: "",
            promptThinkingEnabled: false,
            defaultAudioModel: "",
            systemPrompt: "",
            systemPrompts: { image: "", video: "", text: "", workflow: "", workflowAgent: "" },
            allowCustomChannel: true,
            allowUserRemoteChannel: false,
        },
        auth: { allowRegister: true, linuxDo: { enabled: false } },
        storage: { mode: "local_indexeddb", allowUserProvider: false },
    },
    private: { channels: [], comfyui: { name: "", enabled: false, url: "", timeout: 600, workflows: [] }, promptSync: { enabled: true, cron: "0 0 * * *" }, modelPriceSync: { enabled: true, cron: "0 9 * * *" }, aiLog: { localDirectReportEnabled: false, cleanup: { enabled: false, retentionDays: 14, cron: "0 3 * * *" } }, auth: { linuxDo: { clientId: "", clientSecret: "" } }, storage: { mode: "local_indexeddb", allowUserProvider: false, allowUserGlobalProvider: true, autoSyncAllAssets: false, providers: [], roundRobinCursor: 0, capacityCheck: { enabled: false, cron: "0 */6 * * *" }, capacityLimitBytes: 9 * 1024 * 1024 * 1024 } },
};
const emptyChannel: AdminModelChannel = { id: "", protocol: "openai", name: "", baseUrl: modelChannelDefaultBaseUrls.openai, apiKey: "", apiKeys: [], headers: {}, models: [], weight: 1, timeout: 600, enabled: true, remark: "" };
const emptyS3StorageProvider: AdminStorageProvider = { id: "", name: "", type: "s3", endpoint: "", region: "auto", bucket: "", bucketInHost: false, accessKeyId: "", secretAccessKey: "", publicBaseUrl: "", pathPrefix: "canvas", username: "", password: "", weight: 1, enabled: true, ownerUserId: "", capacityBytes: 0, capacityCheckedAt: "", capacityExceeded: false };
const emptyWebDAVStorageProvider: AdminStorageProvider = { ...emptyS3StorageProvider, name: "", type: "webdav", region: "", allowPrivateNetwork: false };

type SettingsTabKey = "public" | "private" | "comfyui";
type EditorMode = "visual" | "json";
const modelTypes = [
    { key: "image", label: "图片", color: "blue" },
    { key: "video", label: "视频", color: "purple" },
    { key: "text", label: "文本", color: "green" },
    { key: "audio", label: "音频", color: "orange" },
] as const;
const unclassified = { key: "unknown", label: "未分类", color: "default" } as const;

function channelModelRows(channel: AdminModelChannel, keyword: string, capabilities = channel.modelCapabilities) {
    const query = keyword.trim().toLowerCase();
    return uniqueModels(channel.models).filter((model) => model.toLowerCase().includes(query)).map((model) => ({
        model,
        type: modelTypes.find(({ key }) => modelMatchesCapability(model, key, channel.protocol, capabilities)) ?? unclassified,
    }));
}

function modelGroups(rows: ReturnType<typeof channelModelRows>) {
    return [...modelTypes, unclassified].map((type) => ({ ...type, count: rows.filter((row) => row.type === type).length }));
}

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
    return (
        <details className="group border-t border-[var(--ant-color-border-secondary)] open:pb-4">
            <summary className="!flex cursor-pointer list-none items-center justify-between gap-2 py-4 text-[15px] font-semibold hover:text-[var(--ant-color-text-secondary)]">
                {title}
                <RightOutlined className="text-xs group-open:rotate-90" />
            </summary>
            {children}
        </details>
    );
}

export default function AdminSettingsPage() {
    const token = useUserStore((state) => state.token);
    const { message } = App.useApp();
    const [form] = Form.useForm<AdminSettings>();
    const [activeTab, setActiveTab] = useState<SettingsTabKey>("public");
    const [editorMode, setEditorMode] = useState<Record<SettingsTabKey, EditorMode>>({ public: "visual", private: "visual", comfyui: "visual" });
    const [jsonText, setJsonText] = useState<Record<SettingsTabKey, string>>({ public: "", private: "", comfyui: "" });
    const [channels, setChannels] = useState<AdminModelChannel[]>([]);
    const [modelSearch, setModelSearch] = useState("");
    const [modelDrawer, setModelDrawer] = useState<{ index: number; tab: string } | null>(null);
    const [channelForm] = Form.useForm<AdminModelChannel>();
    const [editingChannelIndex, setEditingChannelIndex] = useState<number | null>(null);
    const [isChannelDrawerOpen, setIsChannelDrawerOpen] = useState(false);
    const [workflowChannelDraft, setWorkflowChannelDraft] = useState<AdminModelChannel>(emptyChannel);
    const [testChannelIndex, setTestChannelIndex] = useState<number | null>(null);
    const [testKeyword, setTestKeyword] = useState("");
    const [selectedTestModels, setSelectedTestModels] = useState<string[]>([]);
    const [testingModels, setTestingModels] = useState<string[]>([]);
    const [testResults, setTestResults] = useState<Record<string, { status: "success" | "error"; duration?: string; message: string }>>({});
    const [isModelSelectorOpen, setIsModelSelectorOpen] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [baseline, setBaseline] = useState<Awaited<ReturnType<typeof fetchAdminSettings>> | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [measuringProviderIndex, setMeasuringProviderIndex] = useState<number | null>(null);
    const [modelCosts, setModelCosts] = useState<AdminModelCost[]>([]);
    const [knownModels, setKnownModels] = useState<string[]>([]);
    const publicModels = Form.useWatch(["public", "modelChannel", "availableModels"], form) || [];
    const publicVideoModels = useMemo(() => new Set(filterChannelModelsByCapability(channels, "video", publicModels)), [channels, publicModels]);
    const orderedPublicModels = useMemo(() => uniqueModels([
        ...publicVideoModels,
        ...(["audio", "image", "text"] as const).flatMap((capability) => filterChannelModelsByCapability(channels, capability, publicModels)),
        ...publicModels,
    ]), [channels, publicModels, publicVideoModels]);
    const publicWorkflows = Form.useWatch(["public", "modelChannel", "availableWorkflows"], form) || [];
    const storageProviders = Form.useWatch(["private", "storage", "providers"], form) || [];
    const channelProtocol = Form.useWatch("protocol", channelForm);
    const channelBaseUrl = Form.useWatch("baseUrl", channelForm);
    const modelLabel = useAutoDLWorkflowNames([...channels, { protocol: channelProtocol, baseUrl: channelBaseUrl }]);
    const publicModelLabel = (model: string) => modelLabel(model, channels.find((channel) => channel.protocol === "autodl" && channel.models.includes(model)));
    const channelApiKeyUrl = channelProtocol ? modelChannelApiKeyUrls[channelProtocol] : undefined;
    const channelModels = useMemo(() => collectChannelModels(channels), [channels]);
    // 默认模型下拉同时列进渠道里已有的模型：还没发布任何可用模型时也能先把默认值设好。
    const defaultModelOptions = useMemo(() => uniqueModels([...publicModels, ...channelModels]), [channelModels, publicModels]);
    // 拆图层下拉只列识别为拆层的模型，避免选到普通生图模型
    const layerModelOptions = useMemo(() => [...defaultModelOptions.filter(isLayerDecompositionModel), DESKTOP_LAYERS], [defaultModelOptions]);
    // 助手、提示词优化、音频下拉与后端启用普通渠道候选一致（过滤停用渠道，避免选中后被后端清空）。
    const enabledNormalChannels = useMemo(() => channels.filter((channel) => channel.enabled && !isWorkflowProtocol(channel.protocol)), [channels]);
    const textDefaultOptions = useMemo(() => filterChannelModelsByCapability(enabledNormalChannels, "text", publicModels.length ? publicModels : undefined), [enabledNormalChannels, publicModels]);
    const imageDefaultOptions = useMemo(() => filterChannelModelsByCapability(enabledNormalChannels, "image", publicModels.length ? publicModels : undefined), [enabledNormalChannels, publicModels]);
    const audioDefaultOptions = useMemo(() => filterChannelModelsByCapability(enabledNormalChannels, "audio", publicModels.length ? publicModels : undefined), [enabledNormalChannels, publicModels]);
    // 默认模型下拉带上来源渠道名，避免同名模型分不清是哪家渠道提供的。
    const modelSourceLabel = (model: string) => {
        if (model === DESKTOP_LAYERS) return "Gemini Desktop · 后端所在的 Windows 电脑";
        const source = channels.find((channel) => channel.enabled && !isWorkflowProtocol(channel.protocol) && (channel.models || []).includes(model));
        const label = publicModelLabel(model);
        return source?.name ? `${label} · ${source.name}` : label;
    };
    const comfyWorkflows = (Form.useWatch(["private", "comfyui", "workflows"], { form, preserve: true }) as AdminSettings["private"]["comfyui"]["workflows"] | undefined) || [];
    const channelWorkflows = useMemo(() => collectChannelWorkflows(channels, comfyWorkflows), [channels, comfyWorkflows]);
    const channelTableData = useMemo(() => channels.map((channel, index) => ({
        ...channel, _index: index, _rowKey: `${index}-${channel.name}-${channel.baseUrl}`,
        matches: isWorkflowProtocol(channel.protocol) ? [] : channelModelRows(channel, modelSearch),
    })).filter(({ matches }) => !modelSearch.trim() || matches.length), [channels, modelSearch]);
    const activeMode = editorMode[activeTab];
    const activeJsonText = jsonText[activeTab];
    const jsonError = activeMode === "json" ? getJsonError(activeJsonText) : "";

    function applySettings(snapshot: Awaited<ReturnType<typeof fetchAdminSettings>>, savedChannels?: AdminModelChannel[]) {
        const normalized = normalizeSettings(snapshot);
        const data = savedChannels ? mergeChannelApiKeys(savedChannels, normalized) : normalized;
        setBaseline({ ...structuredClone(data), publicVersion: snapshot.publicVersion, privateVersion: snapshot.privateVersion });
        form.setFieldsValue(data);
        setChannels(data.private.channels);
        setModelCosts(data.public.modelChannel.modelCosts);
        if (savedChannels) rememberKnownModels(data);
        else setKnownModels(collectKnownModels(data));
        setJsonText({
            public: JSON.stringify(data.public, null, 2),
            private: JSON.stringify(data.private, null, 2),
            comfyui: JSON.stringify(data.private.comfyui, null, 2),
        });
    }

    const loadSettings = async () => {
        if (!token) return;
        setIsLoading(true);
        try {
            applySettings(await fetchAdminSettings(token));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取设置失败");
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        let canceled = false;
        queueMicrotask(() => {
            if (!canceled) void loadSettings();
        });
        return () => { canceled = true; };
    }, [token]);

    useEffect(() => {
        if (!token) return;
        const url = new URL(window.location.href);
        const flow = url.searchParams.get("tokendance_oauth");
        const storageKey = flow ? `tokendance:oauth-result:${flow}` : "";
        const raw = storageKey ? sessionStorage.getItem(storageKey) : null;
        if (!raw) return;

        try {
            const result = JSON.parse(raw) as {
                key?: string;
                draft?: Partial<AdminModelChannel>;
                editingChannelIndex?: number | null;
            };
            if (!result.key || !result.draft) throw new Error("TokenDance 授权结果不完整");

            const channel = normalizeChannel({ ...result.draft, apiKey: result.key });
            setActiveTab("private");
            setEditingChannelIndex(typeof result.editingChannelIndex === "number" ? result.editingChannelIndex : null);
            channelForm.setFieldsValue(channel);
            setWorkflowChannelDraft(channel);
            setIsChannelDrawerOpen(true);
            rememberModels(channel.models);
            message.success("TokenDance 登录成功，API Key 已填入");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "TokenDance 授权结果读取失败");
        } finally {
            sessionStorage.removeItem(storageKey);
            url.searchParams.delete("tokendance_oauth");
            window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
        }
    }, [channelForm, message, token]);

    const changeTab = (nextTab: SettingsTabKey) => {
        setActiveTab(nextTab);
    };

    const saveSettings = async (nextChannels?: AdminModelChannel[]) => {
        if (!token || isSaving || isLoading) return false;
        if (!baseline) {
            message.error("设置还没读取成功，请刷新页面后再保存");
            return false;
        }
        const values = nextChannels ? baseline : await collectSettings(form, editorMode, jsonText, message);
        if (!values) return false;
        // 只提交本页改过的部分。渠道变更后的模型交集由服务端基于最新公开配置计算。
        const publicChanged = !nextChannels && JSON.stringify(values.public) !== JSON.stringify(baseline.public);
        const privateChanged = !nextChannels && JSON.stringify(values.private) !== JSON.stringify(baseline.private);
        setIsSaving(true);
        try {
            if (!nextChannels && !publicChanged && !privateChanged) {
                message.info("配置没有变化");
                return true;
            }
            const saved = await saveAdminSettings(token, {
                publicVersion: baseline.publicVersion,
                privateVersion: baseline.privateVersion,
                channels: nextChannels,
                public: publicChanged ? values.public : undefined,
                private: privateChanged ? values.private : undefined,
            });
            clearImageStorageConfigCache();
            clearMediaStorageConfigCache();
            if (nextChannels) {
                const data = mergeChannelApiKeys(nextChannels, normalizeSettings(saved));
                const publicDraft = editorMode.public === "json"
                    ? jsonText.public !== JSON.stringify(baseline.public, null, 2)
                    : JSON.stringify(normalizePublicSetting(form.getFieldValue("public"))) !== JSON.stringify(baseline.public);
                // 保留其他页签的草稿及其原版本，避免把旧草稿标为最新。
                const next = { ...baseline, private: data.private, privateVersion: saved.privateVersion };
                form.setFieldValue(["private", "channels"], data.private.channels);
                setChannels(data.private.channels);
                rememberKnownModels(data);
                if (!publicDraft) {
                    next.public = data.public;
                    next.publicVersion = saved.publicVersion;
                    form.setFieldValue("public", data.public);
                    setModelCosts(data.public.modelChannel.modelCosts);
                    setJsonText(current => ({ ...current, public: JSON.stringify(data.public, null, 2) }));
                }
                setBaseline(structuredClone(next));
            } else {
                applySettings(saved, privateChanged ? values.private.channels : undefined);
            }
            try {
                await useConfigStore.getState().loadPublicSettings();
                message.success("已保存");
            } catch {
                message.warning("已保存，公开配置刷新失败，请刷新页面后查看");
            }
            return true;
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败");
            return false;
        } finally {
            setIsSaving(false);
        }
    };

    const toggleMode = (tab: SettingsTabKey, nextMode: EditorMode) => {
        if (nextMode === "json") {
            setJsonText((current) => ({
                ...current,
                [tab]: JSON.stringify(tab === "public" ? normalizePublicSetting(form.getFieldValue(["public"]) as Partial<AdminSettings["public"]>) : tab === "comfyui" ? normalizeComfyUI(form.getFieldValue(["private", "comfyui"]) as Partial<AdminSettings["private"]["comfyui"]>) : normalizePrivateSetting(form.getFieldValue(["private"]) as Partial<AdminSettings["private"]>), null, 2),
            }));
            setEditorMode((current) => ({ ...current, [tab]: nextMode }));
            return;
        }
        const parsed = parseTabJson(tab, jsonText[tab]);
        if (!parsed) {
            message.error("JSON 格式不正确");
            return;
        }
        if (tab === "comfyui") form.setFieldsValue({ private: { ...normalizePrivateSetting(form.getFieldValue(["private"]) as Partial<AdminSettings["private"]>), comfyui: parsed as AdminSettings["private"]["comfyui"] } });
        else form.setFieldsValue({ [tab]: parsed } as Partial<AdminSettings>);
        if (tab === "private") setChannels((parsed as AdminSettings["private"]).channels);
        if (tab === "public") setModelCosts((parsed as AdminSettings["public"]).modelChannel.modelCosts);
        if (tab !== "comfyui") rememberKnownModels({ ...normalizeSettings(form.getFieldsValue(true) as AdminSettings), [tab]: parsed });
        setEditorMode((current) => ({ ...current, [tab]: nextMode }));
    };

    const formatJson = (tab: SettingsTabKey) => {
        const parsed = parseTabJson(tab, jsonText[tab]);
        if (!parsed) {
            message.error("JSON 格式不正确");
            return;
        }
        if (tab === "public") setModelCosts((parsed as AdminSettings["public"]).modelChannel.modelCosts);
        setJsonText((current) => ({
            ...current,
            [tab]: JSON.stringify(parsed, null, 2),
        }));
    };

    const openChannelDrawer = (index: number | null) => {
        setEditingChannelIndex(index);
        setIsChannelDrawerOpen(true);
        const channel = index === null ? emptyChannel : normalizeChannel(channels[index]);
        channelForm.setFieldsValue({ ...channel, apiKeys: (channel.apiKeys || []).join("\n"), headers: formatChannelHeaders(channel.headers) } as unknown as Parameters<typeof channelForm.setFieldsValue>[0]);
        setWorkflowChannelDraft(channel);
        rememberModels(channel.models);
    };

    const closeChannelDrawer = () => {
        setIsChannelDrawerOpen(false);
        setEditingChannelIndex(null);
        channelForm.resetFields();
    };

    const loginTokenDance = () => {
        void startTokenDanceOAuth({
            target: "admin",
            draft: channelForm.getFieldsValue(true) as unknown as Record<string, unknown>,
            editingChannelIndex,
        }).catch((error) => message.error(error instanceof Error ? error.message : "TokenDance 登录失败"));
    };

    const saveChannel = async () => {
        const values = await channelForm.validateFields();
        const apiKeysText = channelForm.getFieldValue("apiKeys") as string | undefined;
        const extraKeys = apiKeysText ? apiKeysText.split(/[\n,]+/).map((key: string) => key.trim()).filter(Boolean) : [];
        const headersText = channelForm.getFieldValue("headers") as string | undefined;
        const parsedHeaders = parseChannelHeaders(headersText);
        if (parsedHeaders.invalid > 0) message.warning(`有 ${parsedHeaders.invalid} 行请求头格式不对（应为 Name: value），已忽略`);
        const rawValues = { ...values, apiKeys: extraKeys, headers: parsedHeaders.headers };
        const channel = normalizeChannel(isWorkflowProtocol(values.protocol) ? { ...workflowChannelDraft, ...channelForm.getFieldsValue(true), ...rawValues } : { ...rawValues, modelCapabilities: channelForm.getFieldValue("modelCapabilities"), parameterTranslation: channelForm.getFieldValue("parameterTranslation") });
        if (channel.protocol === "runninghub" && (!channel.baseUrl.trim() || (!channel.apiKey.trim() && editingChannelIndex === null))) {
            message.error("请填写 RunningHub Base URL 和积分 API Key");
            return;
        }
        rememberModels(channel.models);
        const nextChannels = [...channels];
        if (editingChannelIndex === null) nextChannels.push(channel);
        else nextChannels[editingChannelIndex] = channel;
        if (await saveSettings(nextChannels)) closeChannelDrawer();
    };

    const fetchChannelModelList = async () => {
        if (!token) return;
        const channel = channelForm.getFieldsValue();
        if (!channel?.baseUrl) {
            message.warning("请先填写接口地址");
            return;
        }
        if (editingChannelIndex === null && !channel?.apiKey) {
            message.warning("请先填写 API Key");
            return;
        }
        return fetchChannelModels(token, { index: editingChannelIndex ?? undefined, channel: normalizeChannel(channel) });
    };

    const openChannelModelSelector = () => setIsModelSelectorOpen(true);

    const closeChannelModelSelector = () => setIsModelSelectorOpen(false);

    const confirmChannelModelSelector = (models: string[], modelCapabilities: ModelCapabilities, parameterTranslation: string) => {
        channelForm.setFieldsValue({ models, modelCapabilities, parameterTranslation });
        rememberModels(models);
        closeChannelModelSelector();
    };

    function rememberModels(models: string[]) {
        setKnownModels((current) => uniqueModels([...current, ...models]));
    }

    function rememberKnownModels(settings: AdminSettings) {
        rememberModels(collectKnownModels(settings));
    }

    const openTestDialog = (index: number) => {
        const channel = normalizeChannel(channels[index]);
        if (!channel.baseUrl || channel.models.length === 0) {
            message.warning("请先填写接口地址和至少一个模型");
            return;
        }
        setTestChannelIndex(index);
        setTestKeyword("");
        setSelectedTestModels([]);
        setTestingModels([]);
        setTestResults({});
    };

    const closeTestDialog = () => {
        setTestChannelIndex(null);
        setTestKeyword("");
        setSelectedTestModels([]);
        setTestingModels([]);
        setTestResults({});
    };

    const testModelOnline = async (model: string) => {
        if (testChannelIndex === null) return;
        if (!token) return;
        const channel = normalizeChannel(channels[testChannelIndex]);
        setTestingModels((current) => [...current, model]);
        try {
            const startedAt = performance.now();
            const result = await testChannelModel(token, { index: testChannelIndex, channel, model });
            setTestResults((current) => ({ ...current, [model]: { status: "success", duration: `${((performance.now() - startedAt) / 1000).toFixed(2)}s`, message: result } }));
        } catch (error) {
            setTestResults((current) => ({ ...current, [model]: { status: "error", message: error instanceof Error ? error.message : "测试失败" } }));
        } finally {
            setTestingModels((current) => current.filter((item) => item !== model));
        }
    };

    const batchTestModels = async () => {
        for (const model of selectedTestModels) {
            await testModelOnline(model);
        }
    };

    const testChannel = testChannelIndex === null ? null : normalizeChannel(channels[testChannelIndex]);
    const testModels = (testChannel?.models || []).filter((model) => `${model} ${modelLabel(model, testChannel)}`.toLowerCase().includes(testKeyword.trim().toLowerCase()));

    async function saveModelTypes(index: number, draft: ModelCapabilities) {
        if (!token) throw new Error("请先登录");
        const channel = channels[index];
        await saveModelCapabilities(token, channel, draft);
        const next = [...channels];
        next[index] = { ...channel, modelCapabilities: draft };
        setChannels(next);
        form.setFieldValue(["private", "channels"], next);
        setModelDrawer(null);
        try {
            const latest = await fetchAdminSettings(token);
            const expected = baseline && { ...baseline.private, channels: next };
            if (baseline && expected && JSON.stringify(normalizePrivateSetting(latest.private)) === JSON.stringify(expected)) {
                setBaseline({ ...baseline, private: structuredClone(expected), privateVersion: latest.privateVersion });
            }
            await useConfigStore.getState().loadPublicSettings();
            message.success("模型分类已保存");
        } catch {
            message.warning("模型分类已保存，公开配置刷新失败，请刷新页面后查看");
        }
    }

    async function measureStorageProviderAt(index: number) {
        if (!token) return;
        const provider = normalizeStorageProvider(form.getFieldValue(["private", "storage", "providers", index]));
        setMeasuringProviderIndex(index);
        try {
            const result = await measureAdminStorageProvider(token, { index, provider });
            applySettings(await fetchAdminSettings(token));
            message.success(`容量统计完成：${formatStorageBytes(result.bytes)}${result.overLimit ? "，已达到上限并禁用" : ""}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "容量统计失败");
        } finally {
            setMeasuringProviderIndex(null);
        }
    }

    return (
        <main className="min-h-full bg-[var(--ant-color-bg-container)] text-[var(--ant-color-text)]">
            <div className="sticky top-0 z-10 border-b border-[var(--ant-color-border-secondary)] bg-[var(--ant-color-bg-container)]">
                    <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-x-2 px-3 md:px-6">
                        <Tabs
                            className="min-w-0 [&_.ant-tabs-nav]:!mb-0 [&_.ant-tabs-nav]:before:!border-0"
                            activeKey={activeTab}
                            onChange={(key) => changeTab(key as SettingsTabKey)}
                            items={[
                                { key: "public", label: "公开配置" },
                                { key: "private", label: "私有配置" },
                                { key: "comfyui", label: "ComfyUI配置" },
                            ]}
                        />
                        <div className="flex flex-wrap items-center gap-2 py-1.5">
                            <Segmented
                                aria-label="编辑模式"
                                value={activeMode}
                                onChange={(value) => toggleMode(activeTab, value as EditorMode)}
                                options={[
                                    { label: "表单", value: "visual" },
                                    { label: "JSON", value: "json" },
                                ]}
                            />
                            <Button type="text" aria-label="刷新" title="刷新" icon={<ReloadOutlined />} loading={isLoading} onClick={() => void loadSettings()} />
                            <Button type="primary" icon={<SaveOutlined />} loading={isSaving} onClick={() => void saveSettings()}>
                                保存设置
                            </Button>
                        </div>
                    </div>
            </div>

                <div className="mx-auto max-w-[1360px] px-3 py-5 md:px-6">
                        {activeMode === "json" ? (
                            <Flex align="center" gap={8} wrap className="mb-4">
                                {jsonError ? (
                                    <Typography.Text type="danger" className="break-all">{jsonError}</Typography.Text>
                                ) : (
                                    <Tag color="success" icon={<CheckCircleOutlined />}>
                                        JSON 格式正确
                                    </Tag>
                                )}
                                <Button icon={<FormatPainterOutlined />} onClick={() => formatJson(activeTab)}>
                                    格式化
                                </Button>
                            </Flex>
                        ) : null}

                    {activeTab === "public" ? (
                        activeMode === "visual" ? (
                            <Form form={form} layout="vertical" initialValues={emptySettings} requiredMark={false}>
                                <Row gutter={16}>
                                    <Col span={24}>
                                        <div className="mb-2 flex items-baseline gap-3">
                                            <Typography.Title level={5} className="!mb-0 shrink-0">模型与工作流</Typography.Title>
                                            <Typography.Text type="secondary" className="min-w-0 !text-xs !leading-[18px]">仅列出已启用渠道中开放的选项。</Typography.Text>
                                        </div>
                                    </Col>
                                    <Col xs={24} lg={12}>
                                        <Form.Item name={["public", "modelChannel", "availableModels"]} label="可用模型">
                                            <Select mode="multiple" maxTagCount="responsive" showSearch={{ optionFilterProp: ["label", "value"] }} placeholder="选择模型" options={channelModels.map((item) => ({ label: publicModelLabel(item), value: item }))} />
                                        </Form.Item>
                                    </Col>
                                    <Col xs={24} lg={12}>
                                        <Form.Item name={["public", "modelChannel", "availableWorkflows"]} label="可用工作流">
                                            <Select mode="multiple" maxTagCount="responsive" showSearch={{ optionFilterProp: ["label", "value"] }} placeholder="选择工作流" options={channelWorkflows} />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24} className="border-t border-[var(--ant-color-border-secondary)] pt-3 [&_.ant-form-item]:!mb-2 [&_.ant-form-item-label]:!pb-0.5 [&_.ant-form-item-extra]:!min-h-0 [&_.ant-form-item-extra]:!text-xs [&_.ant-form-item-extra]:!leading-[18px]">
                                        <div className="mb-2 flex items-baseline gap-3">
                                            <Typography.Title level={5} className="!mb-0 shrink-0">默认模型</Typography.Title>
                                            <Typography.Text type="secondary" className="min-w-0 !text-xs !leading-[18px]">按使用场景分组，下方小字标明每项控制画布哪个位置。基础默认主要对未自行选择模型的用户生效；提示词优化与 AI 设计师对使用云端渠道的用户生效。</Typography.Text>
                                        </div>
                                        {defaultModelOptions.length === 0 ? (
                                            <Typography.Paragraph type="warning">{baseline ? "暂无可选模型，请在私有配置中启用渠道并选择模型。" : isLoading ? "正在读取设置…" : "设置未读取成功，请刷新或重新登录。"}</Typography.Paragraph>
                                        ) : null}
                                        {[
                                            {
                                                title: "生成类默认模型",
                                                desc: "画布上新建或编辑图片、视频、音频节点时，用户没手动选模型就默认用这里的模型。",
                                                items: [
                                                    { field: "defaultImageModel", label: "图片生成", extra: "图片节点文生图、改图的默认模型", options: defaultModelOptions, placeholder: "自动识别" },
                                                    { field: "defaultVideoModel", label: "视频生成", extra: "视频节点生成视频的默认模型", options: defaultModelOptions, placeholder: "自动识别" },
                                                    { field: "defaultAudioModel", label: "音频 / 配音", extra: "音频节点和 AI 设计师 TTS 配音使用", options: audioDefaultOptions, placeholder: "自动识别可用语音模型" },
                                                    { field: "defaultLayerModel", label: "拆图层", extra: "拆图层（PSD 分层）工具专用模型", options: layerModelOptions, placeholder: layerModelOptions.length ? "自动识别" : "暂无拆层模型" },
                                                ],
                                            },
                                            {
                                                title: "工具栏T文本模型",
                                                desc: "画布底部点「T 文本」，选中文本节点后点「编辑」，输入要求让 AI 写字或改写。",
                                                items: [
                                                    { field: "defaultTextModel", label: "文字生成与改写", extra: "用户未选文本模型时，默认用它写作。", options: textDefaultOptions, placeholder: "自动选择可用文本模型" },
                                                    { field: "defaultModel", label: "通用兜底（旧配置项）", extra: "旧版「通用」模型，仅在文本模型失效时兜底，一般留空即可", options: defaultModelOptions, placeholder: "跟随文本模型" },
                                                ],
                                            },
                                            {
                                                title: "输入框「提示词优化」",
                                                desc: "在图片或视频节点下方点「优化提示词」，让 AI 先润色文字。开启思考后可能需要等更久。",
                                                items: [
                                                    { field: "defaultPromptModel", label: "提示词优化模型", extra: "留空时使用画布当前的文本模型。", options: textDefaultOptions, placeholder: "跟随文本模型" },
                                                    { field: "visionModels", label: "优化时向哪些模型发送参考图（多选）", extra: "通常留空，系统会自动识别。若优化模型支持看图却没收到图，在这里选中它。", options: textDefaultOptions, placeholder: "自动识别", multiple: true },
                                                ],
                                            },
                                            {
                                                title: "右侧栏「AI 设计师」",
                                                desc: "在右侧聊天框发送需求时，AI 设计师先规划步骤，需要出图时再调用生图模型。",
                                                items: [
                                                    { field: "defaultAgentModel", label: "AI 设计师 · 聊天与规划", extra: "理解需求、回复消息并决定下一步操作。", options: textDefaultOptions, placeholder: "跟随文本模型" },
                                                    { field: "defaultAgentFallbackModel", label: "AI 设计师 · 备用聊天与规划", extra: "主模型限流等情况下接替对话。", options: textDefaultOptions, placeholder: "自动选择" },
                                                    { field: "defaultAgentImageModel", label: "AI 设计师 · 生图模型", extra: "单独选择后，仅 AI 设计师生图、改图用它。清空后跟随画布。", options: imageDefaultOptions, placeholder: "跟随画布生图模型" },
                                                ],
                                            },
                                        ].map((group, index) => (
                                            <div key={group.title} className={index === 0 ? "mt-1" : "border-t border-[var(--ant-color-border-secondary)] pt-2"}>
                                                <div className="mb-1">
                                                    <Typography.Text strong>{group.title}</Typography.Text>
                                                    <Typography.Text type="secondary" className="block !text-xs !leading-[18px]">{group.desc}</Typography.Text>
                                                </div>
                                                <Row gutter={[16, 0]}>
                                                    {group.items.map((item) => {
                                                        const multiple = "multiple" in item && item.multiple === true;
                                                        return (
                                                            <Col key={item.field} xs={24} md={12} xl={6}>
                                                                {item.field === "defaultPromptModel" ? (
                                                                    <Form.Item label={item.label} extra={item.extra}>
                                                                        <div className="flex items-center gap-2">
                                                                            <Form.Item name={["public", "modelChannel", item.field]} noStyle>
                                                                                <Select showSearch={{ optionFilterProp: ["label", "value"] }} allowClear placeholder={item.placeholder} options={item.options.map((model) => ({ label: modelSourceLabel(model), value: model }))} />
                                                                            </Form.Item>
                                                                            <Form.Item name={["public", "modelChannel", "promptThinkingEnabled"]} noStyle valuePropName="checked">
                                                                                <Checkbox className="!shrink-0 !whitespace-nowrap" title="勾选后提示词优化允许模型深度思考，响应可能变慢">开启思考</Checkbox>
                                                                            </Form.Item>
                                                                        </div>
                                                                    </Form.Item>
                                                                ) : (
                                                                    <Form.Item name={["public", "modelChannel", item.field]} label={item.label} extra={item.extra}
                                                                        getValueProps={item.field === "defaultAgentImageModel" ? value => ({ value: value || undefined }) : undefined}>
                                                                        <Select mode={multiple ? "multiple" : undefined} maxTagCount={multiple ? "responsive" : undefined} showSearch={{ optionFilterProp: ["label", "value"] }} allowClear placeholder={item.placeholder} options={item.options.map((model) => ({ label: modelSourceLabel(model), value: model }))} />
                                                                    </Form.Item>
                                                                )}
                                                            </Col>
                                                        );
                                                    })}
                                                </Row>
                                            </div>
                                        ))}
                                    </Col>
                                    <Col span={24} className="border-t border-[var(--ant-color-border-secondary)] pt-5 pb-3">
                                        <Typography.Title level={5}>用户权限</Typography.Title>
                                        {[
                                            { path: ["modelChannel", "allowCustomChannel"], label: "允许用户自定义渠道" },
                                            { path: ["modelChannel", "allowUserRemoteChannel"], label: "允许普通用户使用云端渠道", note: "关闭后仅可本地直连，管理员不受影响。" },
                                            { path: ["auth", "allowRegister"], label: "允许用户注册", note: "关闭后隐藏注册入口并拒绝新用户注册。" },
                                        ].map(({ path, label, note }) => (
                                            <div key={label} className="flex items-center justify-between gap-3 py-2">
                                                <div>
                                                    <label htmlFor={`public_${path.join("_")}`}>{label}</label>
                                                    {note && <Typography.Text type="secondary" className="block text-xs">{note}</Typography.Text>}
                                                </div>
                                                <Form.Item name={["public", ...path]} noStyle valuePropName="checked">
                                                    <Switch aria-label={label} />
                                                </Form.Item>
                                            </div>
                                        ))}
                                    </Col>
                                    <Col span={24}>
                                      <SettingsGroup title="系统提示词">
                                        <Typography.Paragraph type="secondary">提示词属于公开配置，请勿填写密钥等敏感信息。</Typography.Paragraph>
                                        <Row gutter={16}>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "image"]} label="生图" extra="自动添加到生图提示词前">
                                                    <Input.TextArea rows={4} placeholder="输入提示词" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "video"]} label="视频" extra="自动添加到视频提示词前">
                                                    <Input.TextArea rows={4} placeholder="输入提示词" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "text"]} label="文本 / 问答">
                                                    <Input.TextArea rows={4} placeholder="输入提示词" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "workflow"]} label="工作流运行">
                                                    <Input.TextArea rows={4} placeholder="输入提示词" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "workflowAgent"]} label="工作流创建 Agent">
                                                    <Input.TextArea rows={6} placeholder="输入提示词" />
                                                </Form.Item>
                                            </Col>
                                        </Row>
                                        <Form.Item name={["public", "modelChannel", "systemPrompt"]} hidden>
                                            <Input />
                                        </Form.Item>
                                      </SettingsGroup>
                                      <SettingsGroup title="模型与工作流算力点">
                                        <Table
                                            rowKey="key"
                                            scroll={{ x: 540 }}
                                            pagination={false}
                                            size="small"
                                            dataSource={[
                                                ...orderedPublicModels.map((model) => {
                                                    const video = publicVideoModels.has(model);
                                                    return {
                                                        key: model,
                                                        model,
                                                        label: publicModelLabel(model),
                                                        credits: modelCostCredits(modelCosts, model),
                                                        kind: "model",
                                                        children: video ? [
                                                            ...modelCosts.filter((cost) => cost.model === model && cost.resolution).map((cost, index) => ({ key: `${model}:${cost.resolution}:${index}`, model, label: "", resolution: cost.resolution || "", credits: cost.credits, kind: "resolution" })),
                                                            { key: `${model}:add`, model, label: "", resolution: "", credits: 0, kind: "add" },
                                                        ] : undefined,
                                                    };
                                                }),
                                                ...channels.flatMap((channel) => isWorkflowProtocol(channel.protocol) ? (channel.workflows || []).filter((entry) => entry.enabled && publicWorkflows.includes(`workflow:system:${channel.id}:${entry.kind}:${entry.workflowId}`)).map((entry) => {
                                                    const model = `workflow:system:${channel.id}:${entry.kind}:${entry.workflowId}`;
                                                    return { key: model, model, label: `${channel.name} · ${entry.title || entry.workflowId}（工作流）`, credits: modelCostCredits(modelCosts, model), kind: "workflow" };
                                                }) : []),
                                            ]}
                                            columns={[
                                                {
                                                    title: "模型 / 工作流",
                                                    dataIndex: "model",
                                                    render: (_, item) => item.kind === "resolution" ? (
                                                        <div className="flex items-center gap-2">
                                                            <span>└─</span>
                                                            <Select
                                                                className="!w-32"
                                                                placeholder="选择分辨率"
                                                                value={item.resolution || undefined}
                                                                options={videoResolutionOptions.map((option) => ({ ...option, disabled: option.value !== item.resolution && modelCosts.some((cost) => cost.model === item.model && cost.resolution === option.value) }))}
                                                                onChange={(resolution) => setModelCost(form, setModelCosts, item.model, item.credits, resolution, item.resolution)}
                                                            />
                                                            <Button danger type="text" icon={<DeleteOutlined />} onClick={() => removeModelCost(form, setModelCosts, item.model, item.resolution)} />
                                                        </div>
                                                    ) : item.kind === "add" ? (
                                                        <div className="flex items-center gap-2">
                                                            <span>└─</span>
                                                            <Button type="link" className="!px-0" icon={<PlusOutlined />} disabled={videoResolutionOptions.every((option) => modelCosts.some((cost) => cost.model === item.model && cost.resolution === option.value))} onClick={() => addModelResolutionCost(form, setModelCosts, item.model)}>
                                                                添加分辨率
                                                            </Button>
                                                        </div>
                                                    ) : (
                                                        <span title={item.label}>{item.label}</span>
                                                    ),
                                                },
                                                {
                                                    title: (
                                                        <span className="grid leading-tight">
                                                            <span>计费单价</span>
                                                            <span className="text-xs font-normal text-[var(--ant-color-text-secondary)]">视频模型按秒，工作流按次</span>
                                                        </span>
                                                    ),
                                                    dataIndex: "credits",
                                                    width: 220,
                                                    render: (_, item) => (
                                                        item.kind === "add" ? null : (
                                                            <Space.Compact className="!w-full">
                                                                <InputNumber min={0} step={0.01} precision={2} className="!w-full" value={item.credits} onChange={(value) => setModelCost(form, setModelCosts, item.model, Number(value) || 0, item.resolution || "", item.resolution || "")} />
                                                                <span className="flex h-8 items-center rounded-r-md border border-l-0 border-stone-200 bg-stone-50 px-3 text-sm text-stone-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300">
                                                                    点
                                                                </span>
                                                            </Space.Compact>
                                                        )
                                                    ),
                                                },
                                            ]}
                                            expandable={{
                                                showExpandColumn: false,
                                                expandedRowKeys: publicModels.filter((model) => publicVideoModels.has(model)),
                                                indentSize: 16,
                                            }}
                                        />
                                      </SettingsGroup>
                                    </Col>
                                </Row>
                            </Form>
                        ) : (
                            <div style={{ overflow: "hidden", border: "1px solid var(--ant-color-border)", borderRadius: 6 }}>
                                <CodeMirror
                                    value={activeJsonText}
                                    height="520px"
                                    extensions={[json(), jsonEditorTheme]}
                                    basicSetup={{ foldGutter: true, lineNumbers: true, highlightActiveLine: true, highlightActiveLineGutter: true }}
                                    theme="none"
                                    onChange={(value) => setJsonText((current) => ({ ...current, [activeTab]: value }))}
                                    style={{ fontSize: 13 }}
                                />
                            </div>
                        )
                    ) : activeTab === "comfyui" ? (
                        activeMode === "visual" ? (
                            <Form form={form} layout="vertical" initialValues={emptySettings} requiredMark={false}>
                                <ComfyUISettingsPanel form={form} />
                            </Form>
                        ) : (
                            <div style={{ overflow: "hidden", border: "1px solid var(--ant-color-border)", borderRadius: 6 }}>
                                <CodeMirror
                                    value={activeJsonText}
                                    height="520px"
                                    extensions={[json(), jsonEditorTheme]}
                                    basicSetup={{ foldGutter: true, lineNumbers: true, highlightActiveLine: true, highlightActiveLineGutter: true }}
                                    theme="none"
                                    onChange={(value) => setJsonText((current) => ({ ...current, comfyui: value }))}
                                    style={{ fontSize: 13 }}
                                />
                            </div>
                        )
                    ) : activeMode === "visual" ? (
                        <Form form={form} layout="vertical" initialValues={emptySettings} requiredMark={false}>
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                    <Typography.Title level={5} className="!mb-0">模型与工作流渠道</Typography.Title>
                                    <Flex gap={8} wrap>
                                        <Input allowClear prefix={<SearchOutlined />} placeholder="跨渠道搜索模型名称" value={modelSearch} onChange={(event) => setModelSearch(event.target.value)} style={{ width: 230 }} />
                                        <Button icon={<PlusOutlined />} onClick={() => openChannelDrawer(null)}>新增渠道</Button>
                                    </Flex>
                                </div>
                                <Table
                                    className="mb-5"
                                    rowKey="_rowKey"
                                    size="small"
                                    scroll={{ x: 1020 }}
                                    locale={{ emptyText: modelSearch.trim() ? "没有匹配的模型" : "暂无渠道" }}
                                    pagination={false}
                                    dataSource={channelTableData}
                                    columns={[
                                        { title: "名称", dataIndex: "name", width: 164, ellipsis: true, render: (value) => value || "未命名渠道" },
                                        { title: "协议", dataIndex: "protocol", width: 112, render: (value) => <Tag>{value || "openai"}</Tag> },
                                        { title: "状态", dataIndex: "enabled", width: 120, render: (value, item) => isWorkflowProtocol(item.protocol) ? <Tag>{`启用 ${(item.workflows || []).filter((entry) => entry.enabled).length} / ${(item.workflows || []).length} 条`}</Tag> : <Tag color={value ? "success" : "default"}>{value ? "已启用" : "已停用"}</Tag> },
                                        {
                                            title: "模型 / 工作流",
                                            dataIndex: "models",
                                            ellipsis: true,
                                            render: (_, item) => {
                                                if (isWorkflowProtocol(item.protocol)) return (item.workflows || []).map((entry) => entry.title || entry.workflowId).join("、") || "未配置工作流";
                                                const { matches } = item;
                                                if (!matches.length) return "未配置模型";
                                                const open = (tab: string) => setModelDrawer({ index: item._index, tab });
                                                if (modelSearch.trim()) {
                                                    const match = matches.find(({ model }) => model.toLowerCase() === modelSearch.trim().toLowerCase()) ?? matches[0];
                                                    return (
                                                        <button type="button" className="flex w-full cursor-pointer items-center gap-2 hover:underline" onClick={() => open("all")}>
                                                            <Tag color={match.type.color}>{match.type.label}</Tag>
                                                            <span className="truncate" title={match.model}>{match.model}</span>
                                                            {matches.length > 1 && <Typography.Text type="secondary">另 {matches.length - 1} 个</Typography.Text>}
                                                        </button>
                                                    );
                                                }
                                                return (
                                                    <Flex gap={6} align="center">
                                                        {modelGroups(matches).filter(({ count }) => count).map(({ key, color, label, count }) => (
                                                            <button key={key} type="button" className="cursor-pointer hover:underline" onClick={() => open(key)}>
                                                                <Tag color={color}>{label} {count}</Tag>
                                                            </button>
                                                        ))}
                                                    </Flex>
                                                );
                                            },
                                        },
                                        { title: "权重", dataIndex: "weight", width: 68 },
                                        { title: "超时", dataIndex: "timeout", width: 80, render: (value) => `${value || 600}s` },
                                        {
                                            title: "操作",
                                            key: "actions",
                                            width: 160,
                                            render: (_, item) => (
                                                <Space size={4}>
                                                    {!isWorkflowProtocol(item.protocol) ? <Button size="small" onClick={() => openTestDialog(item._index)}>测试</Button> : null}
                                                    <Button size="small" onClick={() => openChannelDrawer(item._index)}>
                                                        编辑
                                                    </Button>
                                                    <Button
                                                        danger
                                                        size="small"
                                                        aria-label={`删除渠道 ${item.name}`}
                                                        icon={<DeleteOutlined />}
                                                        onClick={() => {
                                                            const nextChannels = [...channels];
                                                            nextChannels.splice(item._index, 1);
                                                            void saveSettings(nextChannels);
                                                        }}
                                                    />
                                                </Space>
                                            ),
                                        },
                                    ]}
                                />
                                <SettingsGroup title="Linux.do 登录">
                                    <Flex vertical gap={14}>
                                        <Typography.Text type="secondary">
                                            回调地址 /api/auth/linux-do/callback（需自行拼接站点前缀）。
                                            <Typography.Link href="https://connect.linux.do" target="_blank" rel="noreferrer">
                                                管理 LinuxDO OAuth App
                                            </Typography.Link>
                                        </Typography.Text>
                                        <Row gutter={16}>
                                            <Col xs={24} md={6}>
                                                <Form.Item name={["public", "auth", "linuxDo", "enabled"]} label="开启 Linux.do 登录" valuePropName="checked">
                                                    <Switch />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={9}>
                                                <Form.Item name={["private", "auth", "linuxDo", "clientId"]} label="Linux.do Client ID">
                                                    <Input />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={9}>
                                                <Form.Item name={["private", "auth", "linuxDo", "clientSecret"]} label="Linux.do Client Secret">
                                                    <Input.Password placeholder="留空则沿用已保存的密钥" />
                                                </Form.Item>
                                            </Col>
                                        </Row>
                                    </Flex>
                                </SettingsGroup>
                                <SettingsGroup title="定时同步">
                                    <Row gutter={16}>
                                        <Col xs={24} md={8}>
                                            <Form.Item name={["private", "promptSync", "enabled"]} label="提示词同步" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={16}>
                                            <Form.Item name={["private", "promptSync", "cron"]} label="Cron 表达式" extra="默认每天 0 点">
                                                <Input placeholder="0 0 * * *" />
                                            </Form.Item>
                                        </Col>
                                    </Row>
                                    <Row gutter={16}>
                                        <Col xs={24} md={8}>
                                            <Form.Item name={["private", "modelPriceSync", "enabled"]} label="模型成本价同步" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={16}>
                                            <Form.Item name={["private", "modelPriceSync", "cron"]} label="Cron 表达式" extra="默认每天 09:00，只覆盖自动来源的价格">
                                                <Input placeholder="0 9 * * *" />
                                            </Form.Item>
                                        </Col>
                                    </Row>
                                </SettingsGroup>
                                <SettingsGroup title="AI 调用日志">
                                    <Row gutter={16}>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "aiLog", "localDirectReportEnabled"]} label="本地直连日志上报" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "aiLog", "cleanup", "enabled"]} label="开启自动清理" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "aiLog", "cleanup", "retentionDays"]} label="保留天数">
                                                <InputNumber min={1} precision={0} className="!w-full" />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "aiLog", "cleanup", "cron"]} label="清理 Cron">
                                                <Input placeholder="0 3 * * *" />
                                            </Form.Item>
                                        </Col>
                                    </Row>
                                </SettingsGroup>
                                <SettingsGroup title="数据存储">
                                    <Row gutter={16}>
                                        <Col xs={24} md={6}>
                                            <Form.Item label="存储模式">
                                                <Input disabled value="自动识别 (动态切换)" />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "storage", "allowUserProvider"]} label="允许用户配置 S3/WebDAV" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "storage", "allowUserGlobalProvider"]} label="允许用户使用全局配置渠道" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "storage", "autoSyncAllAssets"]} label="全部素材云端同步" extra="上传、导入、生成的素材自动同步到云存储" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={8}>
                                            <Form.Item name={["private", "storage", "capacityCheck", "enabled"]} label="定时统计容量" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={8}>
                                            <Form.Item name={["private", "storage", "capacityCheck", "cron"]} label="容量统计 Cron">
                                                <Input placeholder="0 */6 * * *" />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={8}>
                                            <Form.Item name={["private", "storage", "capacityLimitBytes"]} label="容量上限(字节)" extra="默认 9GB，达到后自动禁用该配置">
                                                <InputNumber min={1} className="!w-full" />
                                            </Form.Item>
                                        </Col>
                                    </Row>
                                    <Form.List name={["private", "storage", "providers"]}>
                                        {(fields, { add, remove }) => (
                                            <Flex vertical gap={12}>
                                                <Flex gap={8} wrap>
                                                    <Button icon={<PlusOutlined />} onClick={() => add(newAdminStorageProvider("s3", storageProviders))}>
                                                        新增 S3/R2 配置
                                                    </Button>
                                                    <Button icon={<PlusOutlined />} onClick={() => add(newAdminStorageProvider("webdav", storageProviders))}>
                                                        新增 WebDAV 配置
                                                    </Button>
                                                </Flex>
                                                {fields.map((field) => {
                                                    const provider = storageProviders[field.name] || emptyS3StorageProvider;
                                                    const isWebDAV = provider.type === "webdav";
                                                    const weightField = (
                                                        <Col xs={24} md={3}>
                                                            <Form.Item name={[field.name, "weight"]} label="权重">
                                                                <InputNumber min={1} className="!w-full" />
                                                            </Form.Item>
                                                        </Col>
                                                    );
                                                    return (
                                                        <Card
                                                            key={field.key}
                                                            size="small"
                                                            title={isWebDAV ? "WebDAV" : "S3/R2"}
                                                            extra={
                                                                <Flex gap={8}>
                                                                    <Button size="small" loading={measuringProviderIndex === field.name} onClick={() => void measureStorageProviderAt(field.name)}>
                                                                        统计容量
                                                                    </Button>
                                                                    <Button danger size="small" icon={<DeleteOutlined />} onClick={() => remove(field.name)} />
                                                                </Flex>
                                                            }
                                                        >
                                                            <Form.Item name={[field.name, "type"]} hidden>
                                                                <Input />
                                                            </Form.Item>
                                                            <Row gutter={12}>
                                                                <Col xs={24} md={6}>
                                                                    <Form.Item name={[field.name, "name"]} label="名称">
                                                                        <Input placeholder={isWebDAV ? "WebDAV" : "Cloudflare R2"} />
                                                                    </Form.Item>
                                                                </Col>
                                                                <Col xs={24} md={isWebDAV ? 8 : 6}>
                                                                    <Form.Item name={[field.name, "endpoint"]} label={isWebDAV ? "WebDAV 地址" : "Endpoint"}>
                                                                        <Input placeholder={isWebDAV ? "https://dav.example.com/webdav" : "https://<account>.r2.cloudflarestorage.com"} />
                                                                    </Form.Item>
                                                                </Col>
                                                                {isWebDAV && (
                                                                    <Col xs={24} md={3}>
                                                                        <Form.Item name={[field.name, "allowPrivateNetwork"]} label="允许内网" valuePropName="checked">
                                                                            <Switch />
                                                                        </Form.Item>
                                                                    </Col>
                                                                )}
                                                                {!isWebDAV && (
                                                                    <>
                                                                        <Col xs={24} md={3}>
                                                                            <Form.Item name={[field.name, "region"]} label="Region">
                                                                                <Input placeholder="auto" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={3}>
                                                                            <Form.Item name={[field.name, "bucket"]} label="Bucket">
                                                                                <Input />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={3}>
                                                                            <Form.Item name={[field.name, "bucketInHost"]} label="路径 / 子域名" valuePropName="checked">
                                                                                <Switch />
                                                                            </Form.Item>
                                                                        </Col>
                                                                    </>
                                                                )}
                                                                <Col xs={24} md={isWebDAV ? 4 : 3}>
                                                                    <Form.Item name={[field.name, "enabled"]} label="启用" valuePropName="checked">
                                                                        <Switch
                                                                            onChange={(checked) => {
                                                                                if (!checked) return;
                                                                                const providers = form.getFieldValue(["private", "storage", "providers"]) || [];
                                                                                const type = form.getFieldValue(["private", "storage", "providers", field.name, "type"]);
                                                                                providers.forEach((item: AdminStorageProvider, i: number) => {
                                                                                    if (i !== field.name && item.type !== type) {
                                                                                        form.setFieldValue(["private", "storage", "providers", i, "enabled"], false);
                                                                                    }
                                                                                });
                                                                            }}
                                                                        />
                                                                    </Form.Item>
                                                                </Col>
                                                                {isWebDAV && weightField}
                                                                {isWebDAV ? (
                                                                    <>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "pathPrefix"]} label="远程目录">
                                                                                <Input placeholder="请输入远程目录" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "username"]} label="用户名">
                                                                                <Input />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "password"]} label="密码 / 应用密码">
                                                                                <Input.Password placeholder="留空沿用已保存密码" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={0} md={6} />
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "accessKeyId"]} label="Access Key ID">
                                                                                <Input />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "secretAccessKey"]} label="Secret Access Key">
                                                                                <Input.Password placeholder="留空沿用已保存密钥" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "publicBaseUrl"]} label="公开访问域名">
                                                                                <Input placeholder="可选，不填则走后端代理读取" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={3}>
                                                                            <Form.Item name={[field.name, "pathPrefix"]} label="路径前缀">
                                                                                <Input placeholder="canvas" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        {weightField}
                                                                    </>
                                                                )}
                                                                <Col xs={24} md={4}>
                                                                    <Form.Item label="已用容量">
                                                                        <Typography.Text>{formatStorageBytes(form.getFieldValue(["private", "storage", "providers", field.name, "capacityBytes"]) || 0)}</Typography.Text>
                                                                    </Form.Item>
                                                                </Col>
                                                                <Col xs={24} md={5}>
                                                                    <Form.Item name={[field.name, "capacityCheckedAt"]} label="统计时间">
                                                                        <Input disabled />
                                                                    </Form.Item>
                                                                </Col>
                                                                <Col xs={24} md={3}>
                                                                    <Form.Item name={[field.name, "capacityExceeded"]} label="超限" valuePropName="checked">
                                                                        <Switch disabled />
                                                                    </Form.Item>
                                                                </Col>
                                                            </Row>
                                                        </Card>
                                                    );
                                                })}
                                            </Flex>
                                        )}
                                    </Form.List>
                                </SettingsGroup>
                        </Form>
                    ) : (
                        <div style={{ overflow: "hidden", border: "1px solid var(--ant-color-border)", borderRadius: 6 }}>
                            <CodeMirror
                                value={activeJsonText}
                                height="520px"
                                extensions={[json(), jsonEditorTheme]}
                                basicSetup={{ foldGutter: true, lineNumbers: true, highlightActiveLine: true, highlightActiveLineGutter: true }}
                                theme="none"
                                onChange={(value) => setJsonText((current) => ({ ...current, private: value }))}
                                style={{ fontSize: 13 }}
                            />
                        </div>
                    )}
                </div>
                {modelDrawer && channels[modelDrawer.index] && (
                    <ModelTypeDrawer channel={channels[modelDrawer.index]} initialTab={modelDrawer.tab} initialSearch={modelSearch}
                        onClose={() => setModelDrawer(null)} onSave={(draft) => saveModelTypes(modelDrawer.index, draft)} />
                )}
                <Drawer
                    title={editingChannelIndex === null ? "新增渠道" : "编辑渠道"}
                    open={isChannelDrawerOpen}
                    size={isWorkflowProtocol(channelProtocol) ? "75vw" : 560}
                    onClose={closeChannelDrawer}
                    extra={
                        <Space>
                            <Button onClick={closeChannelDrawer}>取消</Button>
                            <Button type="primary" disabled={isLoading} loading={isSaving} onClick={() => void saveChannel()}>
                                保存
                            </Button>
                        </Space>
                    }
                    destroyOnHidden
                >
                    <Form form={channelForm} layout="vertical" requiredMark={false} initialValues={emptyChannel}>
                        <Row gutter={16}>
                            <Col span={12}>
                                <Form.Item name="name" label="渠道名称" rules={[{ required: true, message: "请输入渠道名称" }]}>
                                    <Input />
                                </Form.Item>
                            </Col>
                            <Col span={12}>
                                <Form.Item name="protocol" label="协议">
                                    <Select
                                        options={modelChannelProtocolOptions}
                                        onChange={(protocol: AdminModelChannel["protocol"]) => {
                                            channelForm.setFieldValue("baseUrl", modelChannelDefaultBaseUrls[protocol]);
                                            setWorkflowChannelDraft((current) => ({ ...current, protocol, baseUrl: modelChannelDefaultBaseUrls[protocol] }));
                                        }}
                                    />
                                </Form.Item>
                            </Col>
                            {!isWorkflowProtocol(channelProtocol) ? <>
                            <Col span={12}>
                                <Form.Item name="weight" label="权重">
                                    <InputNumber min={1} step={1} className="!w-full" />
                                </Form.Item>
                            </Col>
                            <Col span={12}>
                                <Form.Item name="timeout" label="请求超时（秒）" extra="代理请求、模型列表读取、渠道测试">
                                    <InputNumber min={1} step={30} className="!w-full" />
                                </Form.Item>
                            </Col>
                            <Col span={12}>
                                <Form.Item name="enabled" label="启用" valuePropName="checked">
                                    <Switch />
                                </Form.Item>
                            </Col>
                            <Col span={24}>
                                <Form.Item
                                    name="baseUrl"
                                    label={
                                        <span className="relative inline-flex items-center">
                                            接口地址
                                            {channelProtocol === "tokendance" || channelApiKeyUrl ? (
                                                <span className="absolute left-full top-1/2 ml-2 -translate-y-1/2 whitespace-nowrap">
                                                    <Button
                                                        type="primary"
                                                        size="small"
                                                        href={channelProtocol === "tokendance" ? undefined : channelApiKeyUrl}
                                                        target={channelProtocol === "tokendance" ? undefined : "_blank"}
                                                        onClick={channelProtocol === "tokendance" ? () => void loginTokenDance() : undefined}
                                                    >
                                                        {channelProtocol === "tokendance" ? "登录" : "获取 API Key"}
                                                    </Button>
                                                </span>
                                            ) : null}
                                        </span>
                                    }
                                    rules={[{ required: true, message: "请输入接口地址" }]}
                                >
                                    <Input />
                                </Form.Item>
                            </Col>
                            <Col span={24}>
                                <Form.Item name="apiKey" label="API Key" rules={editingChannelIndex === null ? [{ required: true, message: "请输入 API Key" }] : []}>
                                    <Input.Password placeholder={editingChannelIndex === null ? "" : "留空则沿用已保存的 API Key"} />
                                </Form.Item>
                            </Col>
                            {!isWorkflowProtocol(channelProtocol) ? (
                                <Col span={24}>
                                    <Form.Item name="apiKeys" label="额外 API Key" extra="每行一个，生图时与上面的主 Key 一起随机轮换；留空则沿用已保存的额外 Key">
                                        <Input.TextArea rows={3} placeholder={"sk-xxx\nsk-yyy"} />
                                    </Form.Item>
                                </Col>
                            ) : null}
                            {!isWorkflowProtocol(channelProtocol) ? (
                                <Col span={24}>
                                    <Form.Item name="headers" label="自定义请求头" extra="每行一个，格式 Name: value；鉴权头（Authorization 等）以渠道 Key 为准；OpenCode 渠道会自动补 x-opencode-session">
                                        <Input.TextArea rows={2} placeholder={"HTTP-Referer: https://example.com\nx-opencode-session: 固定会话ID（可选）"} />
                                    </Form.Item>
                                </Col>
                            ) : null}
                            {!isWorkflowProtocol(channelProtocol) ? (
                                <>
                                    <Col span={24}>
                                        <Form.Item name="costProvider" label="成本价供应商" extra="对应「模型成本价」里的供应商，如 grsai / tokenfree；同名模型不同渠道靠它区分价格，留空则不区分">
                                            <Input placeholder="如 grsai" />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Typography.Text type="secondary">上游计费口径：填「每单位扣点数 + 多少点折 1 元」或「直接人民币单价」，生成记录会按这个算上游成本；两项都不填则不记录。</Typography.Text>
                                    </Col>
                                    <Col span={6}>
                                        <Form.Item name={["billing", "unit"]} label="计费单位">
                                            <Select allowClear placeholder="次" options={[{ label: "张", value: "image" }, { label: "次", value: "request" }, { label: "秒", value: "second" }]} />
                                        </Form.Item>
                                    </Col>
                                    <Col span={6}>
                                        <Form.Item name={["billing", "pointsPerUnit"]} label="每单位点数">
                                            <InputNumber min={0} className="!w-full" placeholder="如 300" />
                                        </Form.Item>
                                    </Col>
                                    <Col span={6}>
                                        <Form.Item name={["billing", "pointsPerCny"]} label="多少点折 1 元">
                                            <InputNumber min={0} className="!w-full" placeholder="如 16161.62" />
                                        </Form.Item>
                                    </Col>
                                    <Col span={6}>
                                        <Form.Item name={["billing", "unitPriceCny"]} label="直接人民币单价">
                                            <InputNumber min={0} step={0.0001} precision={4} className="!w-full" placeholder="填了不再按点数折算" />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Form.Item name={["billing", "costPath"]} label="上游扣费字段路径" extra="上游响应里真实扣点的字段，如 usage.credits；填了优先用上游实返值，取不到再退回按规则估算">
                                            <Input placeholder="usage.credits" />
                                        </Form.Item>
                                    </Col>
                                </>
                            ) : null}
                            <Col span={24}>
                                <Form.Item label="渠道可用模型">
                                    <Space.Compact style={{ width: "100%" }}>
                                        <Form.Item name="models" noStyle>
                                            <Select mode="tags" showSearch={{ optionFilterProp: ["label", "value"] }} maxTagCount="responsive" tokenSeparators={[",", "\n"]} options={knownModels.map((model) => ({ label: modelLabel(model, { protocol: channelProtocol, baseUrl: channelBaseUrl }), value: model }))} />
                                        </Form.Item>
                                        <Button onClick={() => openChannelModelSelector()}>选择模型</Button>
                                    </Space.Compact>
                                </Form.Item>
                            </Col>
                            </> : <Col span={24} className="mb-3">
                                <WorkflowChannelPane
                                    key={`${editingChannelIndex ?? "new"}:${workflowChannelDraft.id}:${workflowChannelDraft.protocol}`}
                                    channel={workflowChannelDraft as WorkflowChannelSettings}
                                    workflows={workflowChannelDraft.workflows || []}
                                    token={token || ""}
                                    admin={{ index: editingChannelIndex ?? undefined, channel: workflowChannelDraft }}
                                    onChannelChange={(patch) => { channelForm.setFieldsValue(patch); setWorkflowChannelDraft((current) => ({ ...current, ...patch })); }}
                                    onWorkflowsChange={(workflows) => { channelForm.setFieldValue("workflows", workflows); setWorkflowChannelDraft((current) => ({ ...current, workflows })); }}
                                    onBeforeTest={async () => {
                                        const saved = editingChannelIndex === null ? undefined : channels[editingChannelIndex];
                                        if (!saved?.id) throw new Error("请先保存渠道后再测试");
                                        const draft = normalizeChannel({ ...workflowChannelDraft, ...channelForm.getFieldsValue(true) });
                                        if (JSON.stringify(draft) !== JSON.stringify(normalizeChannel(saved))) throw new Error("当前配置有未保存修改，请先保存后再测试");
                                        return saved.id;
                                    }}
                                />
                            </Col>}
                            <Col span={24}>
                                <Form.Item name="remark" label="备注">
                                    <Input.TextArea rows={3} />
                                </Form.Item>
                            </Col>
                        </Row>
                    </Form>
                </Drawer>
                {isModelSelectorOpen ? (
                    <ChannelModelSelectorModal
                        channel={channelForm.getFieldsValue(true)}
                        parameterTranslation={channelForm.getFieldValue("parameterTranslation") || ""}
                        models={channelForm.getFieldValue("models") || []}
                        onCancel={closeChannelModelSelector}
                        onConfirm={confirmChannelModelSelector}
                        onFetchModels={fetchChannelModelList}
                        onModelsFetched={rememberModels}
                    />
                ) : null}
                <Modal
                    title={
                        <Space>
                            {testChannel?.name || "渠道"} 渠道的模型测试<Typography.Text type="secondary">共 {testChannel?.models.length || 0} 个模型</Typography.Text>
                        </Space>
                    }
                    open={testChannelIndex !== null}
                    width={920}
                    onCancel={closeTestDialog}
                    footer={
                        <Space>
                            <Button onClick={closeTestDialog}>取消</Button>
                            <Button type="primary" disabled={!selectedTestModels.length || testingModels.length > 0} onClick={() => void batchTestModels()}>
                                批量测试 {selectedTestModels.length} 个模型
                            </Button>
                        </Space>
                    }
                    destroyOnHidden
                >
                    <Flex vertical gap={12}>
                        <Typography.Text type="secondary">测试会向选中模型发送最小测试请求，用于确认渠道是否有响应。</Typography.Text>
                        <Input.Search placeholder="搜索模型..." allowClear value={testKeyword} onChange={(event) => setTestKeyword(event.target.value)} />
                        <Table
                            rowKey="model"
                            pagination={false}
                            scroll={{ y: 420 }}
                            dataSource={testModels.map((model) => ({ model }))}
                            rowSelection={{
                                selectedRowKeys: selectedTestModels,
                                onChange: (keys) => setSelectedTestModels(keys.map(String)),
                            }}
                            columns={[
                                { title: "模型名称", dataIndex: "model", render: (value) => <Typography.Text strong title={value}>{modelLabel(value, testChannel)}</Typography.Text> },
                                {
                                    title: "状态",
                                    dataIndex: "model",
                                    width: 260,
                                    render: (value) => {
                                        if (testingModels.includes(value)) return <Tag icon={<LoadingOutlined className="animate-spin" />}>测试中</Tag>;
                                        const result = testResults[value];
                                        if (!result) return <Tag>未开始</Tag>;
                                        return result.status === "success" ? (
                                            <Space size={6} wrap>
                                                <Tag color="success">成功</Tag>
                                                <Typography.Text type="secondary">请求时长: {result.duration}</Typography.Text>
                                                {result.message && result.message !== "ok" ? <Typography.Text type="secondary">{result.message}</Typography.Text> : null}
                                            </Space>
                                        ) : (
                                            <Typography.Text type="danger">{result.message}</Typography.Text>
                                        );
                                    },
                                },
                                {
                                    title: "操作",
                                    key: "actions",
                                    width: 120,
                                    render: (_, item) => (
                                        <Button size="small" loading={testingModels.includes(item.model)} onClick={() => void testModelOnline(item.model)}>
                                            测试
                                        </Button>
                                    ),
                                },
                            ]}
                        />
                    </Flex>
                </Modal>
        </main>
    );
}

function normalizeSettings(settings: Partial<AdminSettings> = {}): AdminSettings {
    const privateSetting = normalizePrivateSetting(settings.private);
    return {
        public: {
            ...normalizePublicSetting(settings.public),
        },
        private: privateSetting,
    };
}

function normalizePublicSetting(setting: Partial<AdminSettings["public"]> = {}): AdminSettings["public"] {
    return {
        ...emptySettings.public,
        modelChannel: {
            ...emptySettings.public.modelChannel,
            ...(setting.modelChannel || {}),
            availableModels: setting.modelChannel?.availableModels || [],
            visionModels: setting.modelChannel?.visionModels || [],
            availableWorkflows: setting.modelChannel?.availableWorkflows || [],
            modelCosts: normalizeModelCosts(setting.modelChannel?.modelCosts || []),
            modelPrices: setting.modelChannel?.modelPrices || [],
            channels: setting.modelChannel?.channels || [],
            systemPrompts: {
                ...emptySettings.public.modelChannel.systemPrompts,
                image: setting.modelChannel?.systemPrompts?.image || "",
                video: setting.modelChannel?.systemPrompts?.video || "",
                text: setting.modelChannel?.systemPrompts?.text || "",
                workflow: setting.modelChannel?.systemPrompts?.workflow || "",
                workflowAgent: setting.modelChannel?.systemPrompts?.workflowAgent || "",
            },
        },
        auth: {
            allowRegister: setting.auth?.allowRegister !== false,
            linuxDo: {
                enabled: setting.auth?.linuxDo?.enabled === true,
            },
        },
        storage: {
            mode: setting.storage?.mode || "local_indexeddb",
            allowUserProvider: setting.storage?.allowUserProvider === true,
        },
    };
}

function normalizeModelCosts(items: Partial<AdminSettings["public"]["modelChannel"]["modelCosts"][number]>[]) {
    return items.filter((item) => item.model).map((item) => ({ model: item.model || "", resolution: item.resolution || "", credits: Math.max(0, Number(item.credits) || 0) }));
}

function normalizeComfyUI(setting: Partial<AdminSettings["private"]["comfyui"]> = {}): AdminSettings["private"]["comfyui"] {
    return {
        name: setting.name || "",
        enabled: setting.enabled === true,
        url: (setting.url || "").trim().replace(/\/+$/, ""),
        timeout: Number(setting.timeout) || 600,
        workflows: (setting.workflows || []).map((entry) => ({
            provider: "comfyui",
            kind: "workflow",
            workflowId: (entry.workflowId || "").trim(),
            title: (entry.title || "").trim() || (entry.workflowId || "").trim(),
            shortName: (entry.shortName || "").trim(),
            sortOrder: Number(entry.sortOrder) || 0,
            capability: entry.capability || "image",
            enabled: entry.enabled !== false,
            fields: entry.fields || [],
            workflowJson: entry.workflowJson,
            workflowGraph: entry.workflowGraph,
        })),
    };
}

function normalizePrivateSetting(setting: Partial<AdminSettings["private"]> = {}): AdminSettings["private"] {
    return {
        channels: (setting.channels || []).map(normalizeChannel),
        comfyui: normalizeComfyUI(setting.comfyui),
        promptSync: {
            enabled: setting.promptSync?.enabled !== false,
            cron: setting.promptSync?.cron || "0 0 * * *",
        },
        modelPriceSync: {
            enabled: setting.modelPriceSync?.enabled !== false,
            cron: setting.modelPriceSync?.cron || "0 9 * * *",
            lastSyncAt: setting.modelPriceSync?.lastSyncAt,
            lastSyncNote: setting.modelPriceSync?.lastSyncNote,
        },
        aiLog: {
            localDirectReportEnabled: setting.aiLog?.localDirectReportEnabled === true,
            cleanup: {
                enabled: setting.aiLog?.cleanup?.enabled === true,
                retentionDays: Number(setting.aiLog?.cleanup?.retentionDays) || 14,
                cron: setting.aiLog?.cleanup?.cron || "0 3 * * *",
            },
        },
        auth: {
            linuxDo: {
                clientId: setting.auth?.linuxDo?.clientId || "",
                clientSecret: setting.auth?.linuxDo?.clientSecret || "",
            },
        },
        storage: {
            mode: setting.storage?.mode || "local_indexeddb",
            allowUserProvider: setting.storage?.allowUserProvider === true,
            allowUserGlobalProvider: setting.storage?.allowUserGlobalProvider === true,
            autoSyncAllAssets: setting.storage?.autoSyncAllAssets === true,
            providers: (setting.storage?.providers || []).map(normalizeStorageProvider),
            roundRobinCursor: Number(setting.storage?.roundRobinCursor) || 0,
            capacityCheck: {
                enabled: setting.storage?.capacityCheck?.enabled === true,
                cron: setting.storage?.capacityCheck?.cron || "0 */6 * * *",
            },
            capacityLimitBytes: Number(setting.storage?.capacityLimitBytes) || 9 * 1024 * 1024 * 1024,
        },
    };
}

function normalizeStorageProvider(item: Partial<AdminStorageProvider> = {}): AdminStorageProvider {
    const type = item.type === "webdav" ? "webdav" : "s3";
    return {
        ...(type === "webdav" ? emptyWebDAVStorageProvider : emptyS3StorageProvider),
        ...item,
        id: item.id || "",
        type,
        region: type === "s3" ? item.region || "auto" : "",
        weight: Math.max(1, Number(item.weight) || 1),
        enabled: item.enabled !== false,
        capacityBytes: Number(item.capacityBytes) || 0,
        capacityCheckedAt: item.capacityCheckedAt || "",
        capacityExceeded: item.capacityExceeded === true,
    };
}

function newAdminStorageProvider(type: AdminStorageProvider["type"], providers: AdminStorageProvider[]) {
    const template = type === "webdav" ? emptyWebDAVStorageProvider : emptyS3StorageProvider;
    return {
        ...template,
        enabled: !providers.some((provider) => provider.enabled && provider.type !== type),
    };
}

function formatChannelHeaders(headers?: Record<string, string>) {
    return Object.entries(headers || {})
        .map(([name, value]) => `${name}: ${value}`)
        .join("\n");
}

function parseChannelHeaders(text?: string) {
    const headers: Record<string, string> = {};
    let invalid = 0;
    for (const line of (text || "").split(/\n+/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const index = trimmed.indexOf(":");
        if (index <= 0) {
            invalid += 1;
            continue;
        }
        const name = trimmed.slice(0, index).trim();
        const value = trimmed.slice(index + 1).trim();
        if (name) headers[name] = value;
        else invalid += 1;
    }
    return { headers, invalid };
}

function normalizeChannel(item: Partial<AdminModelChannel> = {}): AdminModelChannel {
    // 渠道抽屉里 headers 是多行文本，其它入口是对象，两种都要能接受。
    const rawHeaders = item.headers as unknown;
    const headers = typeof rawHeaders === "string" ? parseChannelHeaders(rawHeaders).headers : item.headers || {};
    const billing = item.billing;
    const normalizedBilling = billing && (Number(billing.pointsPerUnit) > 0 || Number(billing.unitPriceCny) > 0 || (billing.costPath || "").trim())
        ? {
            unit: billing.unit || "request",
            pointsPerUnit: Number(billing.pointsPerUnit) || 0,
            pointsPerCny: Number(billing.pointsPerCny) || 0,
            unitPriceCny: Number(billing.unitPriceCny) || 0,
            costPath: billing.costPath || "",
        }
        : undefined;
    return {
        id: item.id || "",
        protocol: item.protocol || "openai",
        name: item.name || "",
        baseUrl: item.baseUrl || "",
        apiKey: item.apiKey || "",
        apiKeys: item.apiKeys || [],
        headers,
        models: item.models || [],
        modelCapabilities: item.modelCapabilities || {},
        parameterTranslation: item.parameterTranslation || "",
        costProvider: (item.costProvider || "").trim(),
        billing: normalizedBilling,
        uploadApiKey: item.uploadApiKey || "",
        bridgeId: item.bridgeId || "",
        comfyMode: item.comfyMode || "",
        comfyUrl: item.comfyUrl || "",
        workflowDir: item.workflowDir || "",
        workflows: item.workflows || [],
        weight: Math.max(1, Number(item.weight) || 1),
        timeout: Math.max(1, Number(item.timeout) || 600),
        enabled: item.enabled !== false,
        remark: item.remark || "",
    };
}

function modelCostCredits(items: AdminSettings["public"]["modelChannel"]["modelCosts"], model: string, resolution = "") {
    return items.find((item) => item.model === model && (item.resolution || "") === resolution)?.credits || 0;
}

function setModelCost(form: any, setModelCosts: (items: AdminModelCost[]) => void, model: string, credits: number, resolution = "", previousResolution = resolution) {
    const current = (form.getFieldValue(["public", "modelChannel", "modelCosts"]) || []) as AdminSettings["public"]["modelChannel"]["modelCosts"];
    const next = current.filter((item) => item.model !== model || (item.resolution || "") !== previousResolution);
    next.push({ model, resolution, credits: Math.max(0, credits) });
    form.setFieldValue(["public", "modelChannel", "modelCosts"], next);
    setModelCosts(next);
}

function addModelResolutionCost(form: any, setModelCosts: (items: AdminModelCost[]) => void, model: string) {
    const current = (form.getFieldValue(["public", "modelChannel", "modelCosts"]) || []) as AdminModelCost[];
    const resolution = videoResolutionOptions.find((option) => !current.some((item) => item.model === model && item.resolution === option.value))?.value;
    if (resolution) setModelCost(form, setModelCosts, model, 0, resolution);
}

function removeModelCost(form: any, setModelCosts: (items: AdminModelCost[]) => void, model: string, resolution: string) {
    const current = (form.getFieldValue(["public", "modelChannel", "modelCosts"]) || []) as AdminModelCost[];
    const next = current.filter((item) => item.model !== model || item.resolution !== resolution);
    form.setFieldValue(["public", "modelChannel", "modelCosts"], next);
    setModelCosts(next);
}

function mergeChannelApiKeys(currentChannels: AdminModelChannel[], saved: AdminSettings): AdminSettings {
    const channels = saved.private.channels.map((item, index) => {
        const source = isWorkflowProtocol(item.protocol) ? currentChannels.find((channel) => channel.id === item.id && channel.protocol === item.protocol) : currentChannels[index];
        return { ...item, apiKey: source?.apiKey || item.apiKey, uploadApiKey: source?.uploadApiKey || item.uploadApiKey };
    });
    return {
        public: saved.public,
        private: { ...saved.private, channels },
    };
}

function collectChannelModels(channels: AdminModelChannel[]) {
    return uniqueModels(channels.filter((channel) => channel.enabled && !isWorkflowProtocol(channel.protocol)).flatMap((channel) => channel.models || []));
}

function collectChannelWorkflows(channels: AdminModelChannel[], comfyWorkflows: AdminSettings["private"]["comfyui"]["workflows"] = []) {
    return [
        ...channels.flatMap((channel) => isWorkflowProtocol(channel.protocol) ? (channel.workflows || []).filter((entry) => entry.enabled && entry.provider === channel.protocol).map((entry) => ({ label: `${channel.name} · ${entry.title || entry.workflowId}（工作流）`, value: `workflow:system:${channel.id}:${entry.kind}:${entry.workflowId}` })) : []),
        ...comfyWorkflows.filter((entry) => entry.enabled && entry.workflowId).map((entry) => ({ label: `ComfyUI · ${entry.title || entry.workflowId}（工作流）`, value: `workflow:system:comfyui:${entry.kind || "workflow"}:${entry.workflowId}` })),
    ];
}

function collectKnownModels(settings: AdminSettings) {
    return uniqueModels([...(settings.public.modelChannel.availableModels || []), ...(settings.public.modelChannel.modelCosts || []).map((item) => item.model), ...settings.private.channels.flatMap((channel) => channel.models || [])]);
}

function uniqueModels(models: string[]) {
    return Array.from(new Set(models.filter(Boolean)));
}

function filterModels(models: string[], options: string[]) {
    const optionSet = new Set(options);
    return uniqueModels(models).filter((model) => optionSet.has(model));
}

function ModelTypeDrawer({ channel, initialTab, initialSearch, onClose, onSave }: {
    channel: AdminModelChannel;
    initialTab: string;
    initialSearch: string;
    onClose: () => void;
    onSave: (draft: ModelCapabilities) => Promise<void>;
}) {
    const { message } = App.useApp();
    const [tab, setTab] = useState(initialTab);
    const [keyword, setKeyword] = useState(initialSearch);
    const [draft, setDraft] = useState<ModelCapabilities>(() => ({ ...channel.modelCapabilities }));
    const [saving, setSaving] = useState(false);
    const rows = useMemo(() => channelModelRows(channel, keyword, draft), [channel, keyword, draft]);
    const groups = modelGroups(rows);
    const visible = tab === "all" ? rows : rows.filter(({ type }) => type.key === tab);
    const changes = channel.models.filter((model) => draft[model] !== channel.modelCapabilities?.[model]).length;

    const save = async () => {
        if (saving || !changes) return;
        setSaving(true);
        try {
            await onSave(draft);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存模型分类失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <Drawer open title={`${channel.name || "未命名渠道"} · 模型管理`} size={520} onClose={saving ? undefined : onClose}
            styles={{ body: { display: "flex", flexDirection: "column", overflow: "hidden" } }}
            footer={
                <Flex justify="space-between" align="center">
                    <Typography.Text type="secondary">{changes ? `已修改 ${changes} 个模型` : `共 ${channel.models.length} 个模型`}</Typography.Text>
                    <Space>
                        <Button disabled={saving} onClick={onClose}>取消</Button>
                        <Button type="primary" loading={saving} disabled={!changes} onClick={save}>保存修改</Button>
                    </Space>
                </Flex>
            }>
            <Input allowClear prefix={<SearchOutlined />} placeholder="搜索当前渠道模型" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
            <Tabs size="small" activeKey={tab} onChange={setTab} tabBarGutter={18} items={[
                { key: "all", label: `全部 ${rows.length}` },
                ...groups.filter(({ key, count }) => key !== "unknown" || tab === key || count)
                    .map(({ key, label, count }) => ({ key, label: `${label} ${count}` })),
            ]} />
            <div key={tab} className="min-h-0 overflow-y-auto overscroll-contain">
                {!visible.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的模型" />}
                {visible.map(({ model, type }) => (
                    <div key={model} className="flex items-center gap-3 border-b border-[var(--ant-color-border-secondary)] py-2 pr-1">
                        <span className="min-w-0 flex-1 break-all">{model}</span>
                        <Typography.Text type="secondary" className="!text-xs">{draft[model] ? "手动" : "自动"}</Typography.Text>
                        <Dropdown trigger={["click"]} disabled={saving} menu={{
                            selectable: true,
                            selectedKeys: [draft[model] ?? "auto"],
                            items: [{ key: "auto", label: "自动识别" }, ...modelTypes.map(({ key, label }) => ({ key, label }))],
                            onClick: ({ key }) => {
                                const next = { ...draft };
                                if (key === "auto") delete next[model];
                                else next[model] = key as ModelCapability;
                                setDraft(next);
                            },
                        }}>
                            <button type="button" aria-label={`${model} 分类：${type.label}`} className="cursor-pointer">
                                <Tag color={type.color}>{type.label} <DownOutlined className="!text-[10px]" /></Tag>
                            </button>
                        </Dropdown>
                    </div>
                ))}
            </div>
        </Drawer>
    );
}

function formatStorageBytes(bytes: number) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let value = bytes;
    let index = 0;
    while (value >= 1024 && index < units.length - 1) {
        value /= 1024;
        index += 1;
    }
    return `${value.toFixed(index === 0 ? 0 : 2)} ${units[index]}`;
}

function parseTabJson(tab: "public", value: string): AdminSettings["public"] | null;
function parseTabJson(tab: "private", value: string): AdminSettings["private"] | null;
function parseTabJson(tab: "comfyui", value: string): AdminSettings["private"]["comfyui"] | null;
function parseTabJson(tab: SettingsTabKey, value: string): AdminSettings["public"] | AdminSettings["private"] | AdminSettings["private"]["comfyui"] | null;
function parseTabJson(tab: SettingsTabKey, value: string): AdminSettings["public"] | AdminSettings["private"] | AdminSettings["private"]["comfyui"] | null {
    try {
        if (tab === "comfyui") return normalizeComfyUI(JSON.parse(value) as Partial<AdminSettings["private"]["comfyui"]>);
        return tab === "public" ? normalizePublicSetting(JSON.parse(value) as Partial<AdminSettings["public"]>) : normalizePrivateSetting(JSON.parse(value) as Partial<AdminSettings["private"]>);
    } catch {
        return null;
    }
}

async function collectSettings(form: any, editorMode: Record<SettingsTabKey, EditorMode>, jsonText: Record<SettingsTabKey, string>, message: { error: (value: string) => void }) {
    const values = normalizeSettings(form.getFieldsValue(true) as AdminSettings);
    if (editorMode.public === "json") {
        const publicSetting = parseTabJson("public", jsonText.public);
        if (!publicSetting) {
            message.error("公开配置 JSON 格式不正确");
            return null;
        }
        values.public = publicSetting;
    }
    if (editorMode.private === "json") {
        const privateSetting = parseTabJson("private", jsonText.private);
        if (!privateSetting) {
            message.error("私有配置 JSON 格式不正确");
            return null;
        }
        values.private = privateSetting;
    }
    if (editorMode.comfyui === "json") {
        const comfySetting = parseTabJson("comfyui", jsonText.comfyui);
        if (!comfySetting) {
            message.error("ComfyUI 配置 JSON 格式不正确");
            return null;
        }
        values.private = { ...values.private, comfyui: comfySetting };
    }
    const channelModelList = collectChannelModels(values.private.channels);
    const channelWorkflowList = collectChannelWorkflows(values.private.channels, values.private.comfyui?.workflows || []).map((item) => item.value);
    // 只有真的读到渠道模型时才做交集过滤；否则一次没读到渠道列表的保存会把可用模型清空。
    if (channelModelList.length) values.public.modelChannel.availableModels = filterModels(values.public.modelChannel.availableModels, channelModelList);
    if (channelWorkflowList.length) values.public.modelChannel.availableWorkflows = filterModels(values.public.modelChannel.availableWorkflows, channelWorkflowList);
    return normalizeSettings(values);
}

function getJsonError(value: string) {
    try {
        JSON.parse(value);
        return "";
    } catch (error) {
        return error instanceof Error ? error.message : "JSON 格式不正确";
    }
}
