"use client";

import { App, AutoComplete, Button, Form, Input, Popconfirm, Segmented, Select, Switch } from "antd";
import { useEffect, useRef, useState } from "react";

import { WorkflowFieldMappingEditor } from "@/components/workflow/workflow-field-mapping-editor";
import { WorkflowGraphEditor } from "@/components/workflow/workflow-graph-editor";
import { WorkflowTestWorkbench } from "@/components/workflow/workflow-test-workbench";
import { parseComfyWorkflowJSON } from "@/lib/comfy-workflow-json";
import { mergeWorkflowFieldMappings, normalizeWorkflowFieldMappings, type WorkflowCapability, type WorkflowEntry, type WorkflowKind } from "@/lib/workflow-channel";
import { inspectRunningHub } from "@/services/api/runninghub";
import type { AdminModelChannel } from "@/services/api/admin";
import styles from "./workflow-channel-pane.module.css";

export type WorkflowChannelSettings = {
    id: string;
    protocol: "runninghub" | "comfyui";
    baseUrl: string;
    apiKey: string;
    uploadApiKey?: string;
    bridgeId?: string;
    comfyMode?: string;
    comfyUrl?: string;
    workflowDir?: string;
};

type Props = {
    channel: WorkflowChannelSettings;
    workflows: WorkflowEntry[];
    token: string;
    admin?: { index?: number; channel: AdminModelChannel };
    onChannelChange: (patch: Partial<WorkflowChannelSettings>) => void;
    onWorkflowsChange: (workflows: WorkflowEntry[]) => void;
    onBeforeTest: () => Promise<string>;
};

const capabilityOptions = [{ label: "图片", value: "image" }, { label: "视频", value: "video" }, { label: "音频", value: "audio" }];
const entryKey = (item: WorkflowEntry) => `${item.kind}:${item.workflowId}`;

export function WorkflowChannelPane({ channel, workflows, token, admin, onChannelChange, onWorkflowsChange, onBeforeTest }: Props) {
    const { message } = App.useApp();
    const [selectedKey, setSelectedKey] = useState("");
    const [kind, setKind] = useState<WorkflowKind>("workflow");
    const [workflowId, setWorkflowId] = useState("");
    const [title, setTitle] = useState("");
    const [capability, setCapability] = useState<WorkflowCapability>("image");
    const [jsonText, setJsonText] = useState("");
    const [mode, setMode] = useState<"fields" | "test">("fields");
    const [busy, setBusy] = useState(false);
    const activeRef = useRef(true);
    const selected = workflows.find((item) => entryKey(item) === selectedKey);

    useEffect(() => {
        activeRef.current = true;
        return () => {
            activeRef.current = false;
        };
    }, []);

    const choose = (key?: string) => {
        const item = workflows.find((entry) => entryKey(entry) === key);
        setSelectedKey(key || "");
        setKind(item?.kind || "workflow");
        setWorkflowId(item?.workflowId || "");
        setTitle(item?.title || "");
        setCapability(item?.capability || "image");
        setJsonText(item?.workflowJson ? JSON.stringify(item.workflowJson, null, 2) : "");
    };

    const saveEntry = (item: WorkflowEntry) => {
        const key = entryKey(item);
        const index = workflows.findIndex((entry) => entryKey(entry) === key);
        onWorkflowsChange(index < 0 ? [...workflows, item] : workflows.map((entry, current) => current === index ? item : entry));
        setSelectedKey(key);
    };

    const pull = async () => {
        const id = workflowId.trim();
        if (!id) return message.warning("请先填写工作流 ID");
        setBusy(true);
        try {
            let incoming: WorkflowEntry;
            if (channel.protocol === "runninghub") {
                if (!token) throw new Error("拉取 RunningHub 参数请先登录");
                incoming = await inspectRunningHub(token, { baseUrl: channel.baseUrl, apiKey: channel.apiKey, kind, workflowId: id, title, capability }, admin);
            } else {
                if (!jsonText.trim()) throw new Error("请先粘贴 ComfyUI API 格式工作流 JSON");
                const parsed = parseComfyWorkflowJSON(JSON.parse(jsonText) as Record<string, unknown>);
                const old = workflows.find((entry) => entry.kind === "workflow" && entry.workflowId === id);
                incoming = { provider: "comfyui", kind: "workflow", workflowId: id, title: title.trim() || id, capability, enabled: true, fields: old?.fields || [], workflowJson: parsed.workflowJson, workflowGraph: parsed.workflowGraph || old?.workflowGraph };
            }
            if (!activeRef.current) return;
            const old = workflows.find((entry) => entryKey(entry) === entryKey(incoming));
            const fields = old?.fields.length ? mergeWorkflowFieldMappings(old.fields, incoming.fields, capability) : normalizeWorkflowFieldMappings(incoming.fields, capability);
            const next = { ...incoming, enabled: old?.enabled ?? true, fields, workflowGraph: incoming.workflowGraph || old?.workflowGraph };
            saveEntry(next);
            setTitle(next.title);
            setJsonText(next.workflowJson ? JSON.stringify(next.workflowJson, null, 2) : "");
            message.success(channel.protocol === "runninghub" ? next.fields.some((field) => field.enabled !== false && ["referenceImage", "referenceVideo", "referenceAudio", "mask"].includes(field.source || "")) ? `RunningHub ${kind === "app" ? "App" : "工作流"}参数已保存；生成时会调用 RunningHub 素材上传接口` : `RunningHub ${kind === "app" ? "App" : "工作流"}参数已重新拉取并保存` : "ComfyUI 工作流配置已保存");
        } catch (error) {
            if (activeRef.current) message.error(error instanceof Error ? error.message : "拉取工作流失败");
        } finally {
            if (activeRef.current) setBusy(false);
        }
    };

    const saveJson = () => {
        if (!selected || selected.kind === "app") return;
        try {
            const parsed = parseComfyWorkflowJSON(JSON.parse(jsonText) as Record<string, unknown>);
            saveEntry({ ...selected, workflowJson: parsed.workflowJson, workflowGraph: parsed.workflowGraph || selected.workflowGraph });
            setJsonText(JSON.stringify(parsed.workflowJson, null, 2));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "API JSON 无效");
        }
    };

    return <div className={`${styles.root} space-y-3`} inert={busy}>
        {channel.protocol === "runninghub" ? <div className="grid gap-3 md:grid-cols-2">
            <Form.Item label="Base URL" className="!mb-0"><AutoComplete value={channel.baseUrl} options={[{ label: "中国站 · https://www.runninghub.cn", value: "https://www.runninghub.cn" }, { label: "国际站 · https://www.runninghub.ai", value: "https://www.runninghub.ai" }]} onChange={(baseUrl) => onChannelChange({ baseUrl })}><Input /></AutoComplete></Form.Item>
            <Form.Item label="积分 API Key（提交、查询）" className="!mb-0"><Input.Password value={channel.apiKey} onChange={(event) => onChannelChange({ apiKey: event.target.value })} placeholder={admin?.index === undefined ? "" : "留空沿用已保存密钥"} /></Form.Item>
            <Form.Item label="素材上传 API Key（企业级）" className="!mb-0 md:col-span-2"><Input.Password value={channel.uploadApiKey || ""} onChange={(event) => onChannelChange({ uploadApiKey: event.target.value })} placeholder="没有参考素材可以留空" /></Form.Item>
        </div> : <div className="grid gap-3 md:grid-cols-2">
            <Form.Item label="ComfyUI 地址" className="!mb-0"><Input value={channel.comfyUrl || ""} onChange={(event) => onChannelChange({ comfyUrl: event.target.value })} placeholder="http://<ComfyUI主机>:8189" /></Form.Item>
        </div>}
        <div className="grid gap-3 md:grid-cols-12">
            <Form.Item label="工作流用途" className="!mb-0 md:col-span-6"><Select value={capability} options={capabilityOptions} onChange={(value) => { setCapability(value); if (selected) saveEntry({ ...selected, capability: value }); }} /></Form.Item>
            <Form.Item label="已保存条目" className="!mb-0 md:col-span-6"><Select allowClear value={selectedKey || undefined} options={workflows.map((item) => ({ value: entryKey(item), label: `${item.kind === "app" ? "App" : "Workflow"} · ${item.title || item.workflowId} · ${item.enabled ? "启用" : "停用"}` }))} onChange={choose} placeholder="选择已保存 Workflow / App" /></Form.Item>
            {channel.protocol === "runninghub" ? <Form.Item label="类型" className="!mb-0 md:col-span-3"><Segmented block value={kind} options={[{ label: "Workflow", value: "workflow" }, { label: "App", value: "app" }]} onChange={(value) => { choose(); setKind(value as WorkflowKind); }} /></Form.Item> : null}
            <Form.Item label={kind === "app" ? "webappId" : "workflowId"} className={`!mb-0 ${channel.protocol === "runninghub" ? "md:col-span-3" : "md:col-span-6"}`}><Input value={workflowId} onChange={(event) => setWorkflowId(event.target.value)} /></Form.Item>
            <Form.Item label="显示名称" className="!mb-0 md:col-span-6"><Input value={title} onChange={(event) => setTitle(event.target.value)} onBlur={() => selected && saveEntry({ ...selected, title: title.trim() || selected.workflowId })} /></Form.Item>
            <Form.Item label="操作" className="!mb-0 md:col-span-12"><div className="flex flex-wrap items-center gap-2"><Button type="primary" loading={busy} onClick={() => void pull()}>{selected ? "重新拉取参数" : "拉取参数"}</Button><Switch checked={selected?.enabled === true} disabled={!selected} checkedChildren="启用" unCheckedChildren="停用" onChange={(enabled) => selected && saveEntry({ ...selected, enabled })} /><Popconfirm title="删除当前工作流？" onConfirm={() => { if (!selected) return; onWorkflowsChange(workflows.filter((item) => entryKey(item) !== selectedKey)); choose(); }}><Button danger disabled={!selected}>删除</Button></Popconfirm></div></Form.Item>
        </div>
        <Segmented block value={mode} options={[{ label: "字段配置", value: "fields" }, { label: "测试画布", value: "test" }]} onChange={(value) => setMode(value as "fields" | "test")} />
        {mode === "fields" ? <>
            {selected?.kind === "app" ? <WorkflowFieldMappingEditor fields={selected.fields} onChange={(fields) => saveEntry({ ...selected, fields })} /> : <WorkflowGraphEditor workflowJson={selected?.workflowJson} workflowGraph={selected?.workflowGraph} fields={selected?.fields || []} onChange={(fields) => selected && saveEntry({ ...selected, fields })} disabled={!selected} emptyDescription={`请先拉取 ${channel.protocol === "runninghub" ? "RunningHub" : "ComfyUI"} 工作流`} />}
            {kind !== "app" ? <details className="rounded border border-[var(--ant-color-border)] p-2"><summary>查看或编辑 ComfyUI API JSON</summary><Input.TextArea className="!mt-2" rows={12} spellCheck={false} value={jsonText} disabled={busy} onChange={(event) => setJsonText(event.target.value)} onBlur={channel.protocol === "runninghub" ? saveJson : undefined} placeholder={'{"3":{"class_type":"...","inputs":{}}}'} />{channel.protocol === "comfyui" ? <div className="mt-2 flex justify-end"><Button size="small" loading={busy} disabled={busy || !selected} onClick={saveJson}>应用 JSON</Button></div> : null}</details> : null}
        </> : <><WorkflowTestWorkbench key={`${admin ? "system" : "personal"}:${channel.id}:${selected?.kind || kind}:${selected?.workflowId || ""}`} workflowRef={{ scope: admin ? "system" : "personal", channelId: channel.id, kind: selected?.kind || kind, workflowId: selected?.workflowId || "" }} token={token} provider={channel.protocol} workflowId={selected?.workflowId || ""} workflowKind={selected?.kind || kind} title={selected?.title || ""} capability={selected?.capability || capability} fields={selected?.fields || []} disabled={!selected || !selected.enabled || !token} disabledReason={!selected ? "请先拉取或选择一个已保存的工作流" : !token ? "请先登录" : "此条工作流已停用"} onBeforeTest={onBeforeTest} /></>}
    </div>;
}
