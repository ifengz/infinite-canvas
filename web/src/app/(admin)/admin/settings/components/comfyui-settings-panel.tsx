"use client";

import { PlusOutlined } from "@ant-design/icons";
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Select, Switch, Table, Tag } from "antd";
import type { FormInstance } from "antd";
import { useState } from "react";

import { WorkflowGraphEditor } from "@/components/workflow/workflow-graph-editor";
import styles from "@/components/workflow/workflow-channel-pane.module.css";
import { parseComfyWorkflowJSON } from "@/lib/comfy-workflow-json";
import { mergeWorkflowFieldMappings } from "@/lib/workflow-channel";
import type { WorkflowCapability, WorkflowEntry, WorkflowFieldMapping } from "@/lib/workflow-channel";
import { inspectComfyUIWorkflow, listComfyUIWorkflows, type AdminSettings } from "@/services/api/admin";
import { useUserStore } from "@/stores/use-user-store";

type Draft = { index: number | null; entry: WorkflowEntry; jsonText: string };

const capabilityOptions = [{ label: "图片", value: "image" }, { label: "视频", value: "video" }, { label: "音频", value: "audio" }];

// 已适配 = 画布点击后能弹出填写/涂抹/选择面板：有交互型 source，或有可识别的放大倍数节点。
const interactiveSources = new Set(["prompt", "mask", "aspectRatio"]);
const scaleFieldNames = new Set(["upscale_factor", "upscale_by", "scale_factor", "scale_by", "factor"]);

function isWorkflowAdapted(entry: WorkflowEntry): boolean {
    if (entry.fields?.some((field) => field.enabled !== false && interactiveSources.has(field.source || ""))) return true;
    const graph = entry.workflowJson || {};
    return Object.values(graph).some((raw) => {
        const node = raw as { class_type?: string; inputs?: Record<string, unknown> };
        if (!node?.class_type || !node.inputs || !node.class_type.toLowerCase().includes("upscale")) return false;
        if (Array.isArray(node.inputs.upscale)) return true;
        return Object.keys(node.inputs).some((name) => scaleFieldNames.has(name.toLowerCase()));
    });
}

function discoverFields(workflowJson: Record<string, unknown>): WorkflowFieldMapping[] {
    const fields: WorkflowFieldMapping[] = [];
    let imageOrder = 0;
    for (const [nodeId, raw] of Object.entries(workflowJson)) {
        const node = raw as { class_type?: string; inputs?: Record<string, unknown> };
        if (!node?.class_type || !node.inputs) continue;
        const classType = node.class_type;
        const classKey = classType.toLowerCase();
        for (const [fieldName, value] of Object.entries(node.inputs)) {
            if (Array.isArray(value)) continue;
            const name = fieldName.toLowerCase();
            let source = "";
            let imageIndex = 0;
            if (classKey.includes("loadimage") && name === "image") {
                if (classKey.includes("mask")) source = "mask";
                else {
                    source = "referenceImage";
                    imageOrder += 1;
                    imageIndex = imageOrder;
                }
            } else if (["prompt", "text", "positive_prompt"].includes(name)) {
                source = "prompt";
            }
            fields.push({
                nodeId,
                classType,
                fieldName,
                fieldType: typeof value === "boolean" ? "BOOLEAN" : typeof value === "number" ? (Number.isInteger(value) ? "INTEGER" : "NUMBER") : "TEXT",
                label: `${nodeId} · ${fieldName}`,
                source,
                ...(imageIndex ? { imageOrder: imageIndex } : {}),
                ...(name.includes("seed") ? { randomEnabled: true, min: 0, max: 4294967295 } : {}),
                fieldValue: value,
                enabled: true,
            });
        }
    }
    return fields;
}

export function ComfyUISettingsPanel({ form }: { form: FormInstance<AdminSettings> }) {
    const { message } = App.useApp();
    const token = useUserStore((state) => state.token);
    const workflows = (Form.useWatch(["private", "comfyui", "workflows"], { form, preserve: true }) as WorkflowEntry[] | undefined) || [];
    const comfyUrl = (Form.useWatch(["private", "comfyui", "url"], { form, preserve: true }) as string | undefined) || "";
    const [draft, setDraft] = useState<Draft | null>(null);
    const [remote, setRemote] = useState<{ open: boolean; names: string[]; loading: boolean; selected: string[]; importing: boolean }>({ open: false, names: [], loading: false, selected: [], importing: false });
    const [remoteSearch, setRemoteSearch] = useState("");

    const saveWorkflows = (next: WorkflowEntry[]) => form.setFieldValue(["private", "comfyui", "workflows"], next);

    const closeRemote = () => {
        setRemote({ open: false, names: [], loading: false, selected: [], importing: false });
        setRemoteSearch("");
    };

    const openRemote = async () => {
        if (!token) return message.warning("请先登录");
        setRemote({ open: true, names: [], loading: true, selected: [], importing: false });
        setRemoteSearch("");
        try {
            const names = await listComfyUIWorkflows(token, comfyUrl.trim() || undefined);
            setRemote((current) => ({ ...current, names, loading: false }));
        } catch (error) {
            closeRemote();
            message.error(error instanceof Error ? error.message : "读取 ComfyUI 工作流列表失败");
        }
    };

    const toggleRemote = (name: string, checked: boolean) => {
        setRemote((current) => ({ ...current, selected: checked ? Array.from(new Set([...current.selected, name])) : current.selected.filter((item) => item !== name) }));
    };

    const importRemote = async (all: boolean) => {
        if (!token) return message.warning("请先登录");
        const names = Array.from(new Set(all ? remote.names : remote.selected));
        if (!names.length) return;
        setRemote((current) => ({ ...current, importing: true }));
        const entries: WorkflowEntry[] = [];
        const failures: string[] = [];
        let cursor = 0;
        await Promise.all(Array.from({ length: Math.min(4, names.length) }, async () => {
            while (cursor < names.length) {
                const name = names[cursor++];
                try {
                    entries.push(await inspectComfyUIWorkflow(token, name, comfyUrl.trim() || undefined));
                } catch {
                    failures.push(name);
                }
            }
        }));
        const next = [...workflows];
        let created = 0;
        let updated = 0;
        for (const entry of entries) {
            const index = next.findIndex((item) => item.workflowId === entry.workflowId);
            if (index < 0) {
                next.push(entry);
                created += 1;
                continue;
            }
            const exists = next[index];
            const capability = entry.capability || exists.capability || "image";
            next[index] = {
                ...entry,
                title: entry.title || exists.title,
                capability,
                enabled: exists.enabled,
                shortName: exists.shortName || entry.shortName || "",
                sortOrder: entry.sortOrder ?? exists.sortOrder ?? 0,
                fields: mergeWorkflowFieldMappings(exists.fields, entry.fields, capability),
            };
            updated += 1;
        }
        saveWorkflows(next);
        if (entries.length) message.success(`已导入 ${entries.length} 条工作流（新增 ${created}，更新 ${updated}）${failures.length ? `，${failures.length} 条失败` : ""}，可继续编辑后点击「保存设置」`);
        else message.error(`导入失败${failures.length ? `：${failures.slice(0, 2).join("、")}` : ""}`);
        closeRemote();
    };

    const openDraft = (entry?: WorkflowEntry) => {
        setDraft({ index: entry ? workflows.indexOf(entry) : null, entry: entry || { provider: "comfyui", kind: "workflow", workflowId: "", title: "", shortName: "", sortOrder: 0, capability: "image", enabled: true, fields: [], workflowJson: {} }, jsonText: entry?.workflowJson ? JSON.stringify(entry.workflowJson, null, 2) : "" });
    };

    const patchDraft = (patch: Partial<WorkflowEntry>) => setDraft((current) => current ? { ...current, entry: { ...current.entry, ...patch } } : current);

    const parseDraftJson = () => {
        if (!draft) return;
        try {
            const source = JSON.parse(draft.jsonText) as Record<string, unknown>;
            const parsed = parseComfyWorkflowJSON(source);
            const fields = draft.entry.fields.length ? draft.entry.fields : discoverFields(parsed.workflowJson);
            setDraft({ ...draft, entry: { ...draft.entry, workflowJson: parsed.workflowJson, workflowGraph: parsed.workflowGraph, fields }, jsonText: JSON.stringify(parsed.workflowJson, null, 2) });
            message.success("API JSON 已解析");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "API JSON 无效");
        }
    };

    const saveDraft = () => {
        if (!draft) return;
        const entry = { ...draft.entry, workflowId: draft.entry.workflowId.trim(), title: draft.entry.title.trim() || draft.entry.workflowId.trim(), shortName: (draft.entry.shortName || "").trim(), sortOrder: Number(draft.entry.sortOrder) || 0 };
        if (!entry.workflowId) return message.warning("请填写工作流 ID");
        if (!entry.workflowJson || !Object.keys(entry.workflowJson).length) return message.warning("请先粘贴并解析 ComfyUI API JSON");
        const next = draft.index === null ? [...workflows, entry] : workflows.map((item, index) => index === draft.index ? entry : item);
        saveWorkflows(next);
        setDraft(null);
    };

    return <div className="space-y-5">
        <div>
            <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                    <div className="font-medium">连接设置</div>
                    <div className="text-xs text-[var(--ant-color-text-secondary)]">后端直连 ComfyUI 服务，无需 Bridge</div>
                </div>
                <div className="flex items-center gap-2">
                    <span className="text-sm">启用</span>
                    <Form.Item name={["private", "comfyui", "enabled"]} valuePropName="checked" className="!mb-0">
                        <Switch aria-label="启用 ComfyUI" />
                    </Form.Item>
                </div>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
                <Form.Item name={["private", "comfyui", "name"]} label="显示名称" className="!mb-0">
                    <Input placeholder="ComfyUI" />
                </Form.Item>
                <Form.Item name={["private", "comfyui", "url"]} label="ComfyUI 地址" className="!mb-0">
                    <Input placeholder="http://<ComfyUI主机>:8189" />
                </Form.Item>
                <Form.Item name={["private", "comfyui", "timeout"]} label="超时（秒）" className="!mb-0">
                    <InputNumber min={30} max={3600} className="!w-full" />
                </Form.Item>
            </div>
        </div>
        <div>
            <div className="mb-2 flex items-center justify-between">
                <div>
                    <div className="font-medium">工作流</div>
                    <div className="text-xs text-[var(--ant-color-text-secondary)]">勾选后才会出现在用户端，改动需点右上角「保存设置」生效</div>
                </div>
                <div className="flex gap-2">
                    <Button loading={remote.loading && remote.open} onClick={() => void openRemote()}>从 ComfyUI 读取</Button>
                    <Button icon={<PlusOutlined />} onClick={() => openDraft()}>添加工作流</Button>
                </div>
            </div>
            <Table
                rowKey={(item) => item.workflowId || `${item.title}-${workflows.indexOf(item)}`}
                size="small"
                pagination={false}
                locale={{ emptyText: "还没有配置工作流" }}
                rowSelection={{
                    columnTitle: <span className="whitespace-nowrap">显示</span>,
                    columnWidth: 56,
                    selectedRowKeys: workflows.filter((item) => item.enabled).map((item) => item.workflowId),
                    onChange: (keys) => {
                        const enabled = new Set(keys.map(String));
                        saveWorkflows(workflows.map((item) => ({ ...item, enabled: enabled.has(item.workflowId) })));
                    },
                }}
                dataSource={workflows}
                columns={[
                    { title: "名称", dataIndex: "title", width: 260, render: (value, item) => <div className="flex min-w-0 items-center gap-1.5">{isWorkflowAdapted(item) ? <Tag color="success" className="!mr-0 shrink-0">已适配</Tag> : null}<span className="block truncate" title={value || item.workflowId}>{value || item.workflowId}</span></div> },
                    { title: "简称", dataIndex: "shortName", width: 170, render: (value) => value || "-" },
                    { title: "排序", dataIndex: "sortOrder", width: 70, render: (value) => Number(value) || 0 },
                    { title: "工作流 ID", dataIndex: "workflowId", width: 270, render: (value) => <span className="block truncate font-mono text-xs" title={value}>{value}</span> },
                    { title: "用途", dataIndex: "capability", width: 90, render: (value) => <Tag>{capabilityOptions.find((option) => option.value === value)?.label || value}</Tag> },
                    {
                        title: "操作",
                        width: 150,
                        render: (_, item, index) => <div className="flex gap-2">
                            <Button size="small" onClick={() => openDraft(item)}>编辑</Button>
                            <Button size="small" danger onClick={() => saveWorkflows(workflows.filter((_, current) => current !== index))}>删除</Button>
                        </div>,
                    },
                ]}
            />
        </div>
        <Modal
            open={remote.open}
            title="从 ComfyUI 读取工作流"
            centered
            width={520}
            onCancel={closeRemote}
            footer={(
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-[var(--ant-color-text-secondary)]">已选 {remote.selected.length} / {remote.names.length} 条</span>
                    <div className="flex items-center gap-2">
                        <Button onClick={closeRemote} disabled={remote.importing}>取消</Button>
                        <Button loading={remote.importing} disabled={remote.importing || remote.loading || !remote.selected.length} onClick={() => void importRemote(false)}>导入所选</Button>
                        <Button type="primary" loading={remote.importing} disabled={remote.importing || remote.loading || !remote.names.length} onClick={() => void importRemote(true)}>全部导入</Button>
                    </div>
                </div>
            )}
        >
            <div className="space-y-2">
                <div className="text-xs text-[var(--ant-color-text-secondary)]">读取地址：{comfyUrl || "未填写 ComfyUI 地址"}</div>
                <Input allowClear value={remoteSearch} disabled={remote.loading} placeholder={remote.loading ? "正在读取…" : `共 ${remote.names.length} 条工作流，搜索名称`} onChange={(event) => setRemoteSearch(event.target.value)} />
                {remote.loading ? (
                    <div className="py-10 text-center text-sm text-[var(--ant-color-text-secondary)]">正在读取 ComfyUI 工作流列表…</div>
                ) : (
                    <>
                        {(() => {
                            const keyword = remoteSearch.trim().toLowerCase();
                            const visibleNames = remote.names.filter((name) => !keyword || name.toLowerCase().includes(keyword));
                            const allVisibleSelected = visibleNames.length > 0 && visibleNames.every((name) => remote.selected.includes(name));
                            return (
                                <>
                                    <label className="flex items-center gap-2 px-1 text-xs text-[var(--ant-color-text-secondary)]">
                                        <Checkbox
                                            checked={allVisibleSelected}
                                            indeterminate={!allVisibleSelected && visibleNames.some((name) => remote.selected.includes(name))}
                                            onChange={(event) => setRemote((current) => {
                                                const next = new Set(current.selected);
                                                visibleNames.forEach((name) => event.target.checked ? next.add(name) : next.delete(name));
                                                return { ...current, selected: Array.from(next) };
                                            })}
                                        />
                                        全选当前列表（{visibleNames.length} 条）
                                    </label>
                                    <div className="thin-scrollbar max-h-[46vh] space-y-0.5 overflow-y-auto rounded-md border border-[var(--ant-color-border-secondary)] p-2">
                                        {visibleNames.length ? visibleNames.map((name) => (
                                            <label key={name} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-[var(--ant-color-fill-quaternary)]">
                                                <Checkbox checked={remote.selected.includes(name)} onChange={(event) => toggleRemote(name, event.target.checked)} />
                                                <Tag color="success" className="!mr-0 shrink-0">已适配</Tag>
                                                <span className="truncate" title={name}>{name}</span>
                                            </label>
                                        )) : <div className="py-6 text-center text-sm text-[var(--ant-color-text-secondary)]">没有匹配的工作流</div>}
                                    </div>
                                </>
                            );
                        })()}
                    </>
                )}
            </div>
        </Modal>
        <Modal
            open={Boolean(draft)}
            title={draft?.index === null ? "添加工作流" : "编辑工作流"}
            width="min(1040px, 94vw)"
            centered
            styles={{ body: { maxHeight: "78vh", overflowY: "auto", paddingTop: 8 } }}
            onCancel={() => setDraft(null)}
            onOk={saveDraft}
            okText="保存"
        >
            {draft ? <div className={`${styles.root} [&_.workflow-graph-editor]:!min-h-[360px] [&_.workflow-graph-stage]:!min-h-[360px] [&_.workflow-graph-sidebar]:!max-h-[360px] space-y-3`}>
                <div className="grid gap-3 md:grid-cols-3">
                    <Form.Item label="工作流 ID" className="!mb-0" required><Input value={draft.entry.workflowId} onChange={(event) => patchDraft({ workflowId: event.target.value })} /></Form.Item>
                    <Form.Item label="显示名称" className="!mb-0"><Input value={draft.entry.title} onChange={(event) => patchDraft({ title: event.target.value })} /></Form.Item>
                    <Form.Item label="简称（工具栏按钮名）" className="!mb-0"><Input value={draft.entry.shortName || ""} placeholder="留空则用显示名称" onChange={(event) => patchDraft({ shortName: event.target.value })} /></Form.Item>
                    <Form.Item label="用途" className="!mb-0"><Select value={draft.entry.capability} options={capabilityOptions} onChange={(value) => patchDraft({ capability: value as WorkflowCapability })} /></Form.Item>
                    <Form.Item label="排序（小的在前）" className="!mb-0"><InputNumber value={draft.entry.sortOrder || 0} className="!w-full" onChange={(value) => patchDraft({ sortOrder: Number(value) || 0 })} /></Form.Item>
                    <Form.Item label="启用" className="!mb-0"><Switch checked={draft.entry.enabled} onChange={(enabled) => patchDraft({ enabled })} /></Form.Item>
                </div>
                <div>
                    <div className="mb-1 flex items-center justify-between">
                        <span className="text-sm">ComfyUI API JSON</span>
                        <Button size="small" type="primary" ghost onClick={parseDraftJson}>解析 JSON</Button>
                    </div>
                    <Input.TextArea rows={5} spellCheck={false} value={draft.jsonText} onChange={(event) => setDraft({ ...draft, jsonText: event.target.value })} placeholder={'{"3":{"class_type":"...","inputs":{}}}'} />
                </div>
                <div>
                    <div className="mb-1 text-sm">字段映射</div>
                    <WorkflowGraphEditor workflowJson={draft.entry.workflowJson} workflowGraph={draft.entry.workflowGraph} fields={draft.entry.fields} onChange={(fields) => patchDraft({ fields })} emptyDescription="请先粘贴并解析 API JSON" />
                </div>
            </div> : null}
        </Modal>
    </div>;
}
