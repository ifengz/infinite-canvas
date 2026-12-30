"use client";

import { DownloadOutlined, EyeOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { App, Button, DatePicker, Flex, Form, Image, Input, Modal, Table, Tag, Tooltip, Typography } from "antd";
import { useMemo, useRef, useState } from "react";
import { costAmount, formatAmount, taskCsv, useAdminTasks } from "../use-admin-tasks";

import { adminImageMediaUrl, adminImageThumbUrl, fetchAdminImageTask, fetchAdminImageTasks, fetchAdminImageTasksExport, type AdminImageTask } from "@/services/api/admin";
import { useUserStore } from "@/stores/use-user-store";

function TaskImage({ item, position = 0 }: { item: AdminImageTask; position?: number }) {
    const [source, setSource] = useState<"server" | "direct" | "failed">("server");
    if (source === "failed") {
        return <button type="button" className="cursor-pointer text-xs" title="图片暂不可用，点击重新加载" onClick={() => setSource("server")}>重试</button>;
    }
    const direct = source === "direct" && position === 0 && item.imageUrl;
    return (
        <Image
            src={direct || adminImageThumbUrl(item.id, position)}
            preview={{ src: direct || adminImageMediaUrl(item.id, position) }}
            referrerPolicy="no-referrer"
            onError={() => setSource(source === "server" && position === 0 && item.imageUrl ? "direct" : "failed")}
            alt="生成图"
            width={56}
            height={42}
            loading="lazy"
            decoding="async"
            style={{ objectFit: "cover", borderRadius: 6 }}
        />
    );
}

export default function AdminImageTasksPage() {
    const { token, keyword, setKeyword, range, apply, filter, page, setPage, pageSize, setPageSize, tasks, total, loading, error } = useAdminTasks("image", fetchAdminImageTasks);
    const { message } = App.useApp();
    const [exporting, setExporting] = useState(false);
    const [detail, setDetail] = useState<AdminImageTask | null>(null);
    const [detailLoadingId, setDetailLoadingId] = useState("");
    const detailLoadingRef = useRef(false);

    // 请求/返回体可能很大，列表不返回，点详情时按需加载。
    const openDetail = async (id: string) => {
        const currentToken = useUserStore.getState().token;
        if (!currentToken || detailLoadingRef.current) return;
        detailLoadingRef.current = true;
        setDetailLoadingId(id);
        try {
            setDetail(await fetchAdminImageTask(currentToken, id));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取生成详情失败");
        } finally {
            detailLoadingRef.current = false;
            setDetailLoadingId("");
        }
    };

    const exportTasks = async () => {
        if (!token) return;
        setExporting(true);
        try {
            const pages = fetchAdminImageTasksExport(token, filter, total);
            const header = ["ID", "时间", "运营", "用户ID", "Prompt", "功能", "模型", "渠道", "渠道ID", "接口", "状态", "失败原因", "失败详情", "扣点", "上游口径", "上游点数", "上游扣费", "成本来源", "工作流引用", "生成图地址", "MIME", "宽", "高", "字节数", "来源", "来源ID", "节点ID", "生成类型", "开始时间", "完成时间", "耗时", "请求体", "返回体"];
            const blob = await taskCsv(pages, header, (item) => {
                const rawUrl = imageTaskUrl(item) || (item.hasImage ? adminImageMediaUrl(item.id) : "");
                let imageUrl = "";
                if (rawUrl) {
                    try { imageUrl = new URL(rawUrl, window.location.origin).toString(); } catch { imageUrl = rawUrl; }
                }
                return [
                    item.id, item.createdAt, item.userDisplayName || item.userId, item.userId, item.prompt, item.feature || "", item.model,
                    item.channelName, item.channelId ?? "", item.endpoint, statusLabel(item.status), item.error || item.errorDetail || "",
                    item.errorDetail || "", item.credits, item.upstreamBilling || "", item.upstreamPoints ?? (item.costSource === "actual" ? 0 : ""), costAmount(item), costSourceLabel(item.costSource), item.workflowRef || "", imageUrl,
                    item.mimeType || "", item.width || "", item.height || "", item.bytes || "", item.source || "", item.sourceId || "",
                    item.nodeId || "", item.generationType || "", item.startedAt || "", item.completedAt || "",
                    formatDuration(item.startedAt, item.completedAt), item.requestBody || "", item.responseBody || "",
                ];
            }, csvCell);
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            const stamp = new Date().toISOString().slice(0, 10);
            link.download = `生成记录_${stamp}.csv`;
            link.click();
            URL.revokeObjectURL(url);
            message.success(`已导出 ${total} 条生成记录`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导出失败");
        } finally {
            setExporting(false);
        }
    };

    const columns = useMemo(
        () => [
            { title: "生成图", key: "image", width: 96, render: (_: unknown, item: AdminImageTask) => item.archives?.length ? (
                <Image.PreviewGroup>
                    <Flex gap={6} wrap>
                        {item.archives.map(({ position, status, error }) => (
                            <Flex key={`${item.id}:${position}:${status}`} vertical align="center" gap={2}>
                                <TaskImage item={item} position={position} />
                                <Tooltip title={error}>
                                    <Typography.Text style={{ fontSize: 12 }} type={status === "failed" ? "danger" : error ? "warning" : "secondary"}>
                                        {status === "ready" ? "已归档" : status === "failed" ? "归档失败" : error === "原图已保存在任务中，等待启用 WebDAV" ? "已存本地" : error ? "待重试" : "归档中"}
                                    </Typography.Text>
                                </Tooltip>
                            </Flex>
                        ))}
                    </Flex>
                </Image.PreviewGroup>
            ) : item.hasImage ? (
                <TaskImage key={item.id + item.imageUrl} item={item} />
            ) : <Typography.Text type="secondary">-</Typography.Text> },
            { title: "时间", dataIndex: "createdAt", width: 178, render: (value: string) => formatTime(value) },
            { title: "运营", dataIndex: "userDisplayName", width: 140, render: (_: string, item: AdminImageTask) => item.userDisplayName || item.userId || "-" },
            { title: "Prompt", dataIndex: "prompt", ellipsis: true, render: (value: string) => value || "-" },
            { title: "功能", dataIndex: "feature", width: 100, render: (value: string) => value || "-" },
            { title: "模型", dataIndex: "model", width: 160, ellipsis: true },
            { title: "渠道", dataIndex: "channelName", width: 130, ellipsis: true },
            { title: "接口", dataIndex: "endpoint", width: 160, ellipsis: true },
            { title: "状态", dataIndex: "status", width: 100, render: (value: string, item: AdminImageTask) => <Tag color={value === "completed" ? "success" : "error"}>{statusLabel(value)}{item.error ? " · 失败" : ""}</Tag> },
            { title: "耗时", key: "duration", width: 100, render: (_: unknown, item: AdminImageTask) => formatDuration(item.startedAt, item.completedAt) },
            { title: "扣点", dataIndex: "credits", width: 80 },
            { title: "上游口径", key: "upstreamBilling", width: 190, ellipsis: true, render: (_: unknown, item: AdminImageTask) => item.upstreamBilling || "-" },
            { title: "上游扣费", key: "amountCny", width: 110, render: (_: unknown, item: AdminImageTask) => <Tooltip title={`成本来源：${costSourceLabel(item.costSource)}`}>{formatAmount(item)}</Tooltip> },
            { title: "详情", key: "actions", width: 88, fixed: "right" as const, render: (_: unknown, item: AdminImageTask) => <Button size="small" icon={<EyeOutlined />} loading={detailLoadingId === item.id} onClick={() => void openDetail(item.id)}>详情</Button> },
        ],
        [detailLoadingId],
    );

    return (
        <main className="p-3 md:px-6">
                <Form layout="vertical" onFinish={() => apply(keyword, range)}>
                    <div className="flex flex-wrap items-center gap-2">
                        <Input className="min-w-[240px] flex-1 lg:max-w-[460px]" value={keyword} placeholder="搜索提示词、运营、模型或渠道" onChange={(event) => setKeyword(event.target.value)} />
                        <DatePicker value={range?.[0].isSame(range[1], "day") ? range[0] : null} onChange={(day) => apply(keyword, day ? [day, day] : null)} placeholder="按日期筛选" />
                        <DatePicker.RangePicker value={range} onChange={(value) => apply(keyword, value?.[0] && value?.[1] ? [value[0], value[1]] : null)} placeholder={["开始日期", "结束日期"]} />
                        <Button htmlType="submit" type="primary" icon={<SearchOutlined />}>查询</Button>
                        <Button icon={<DownloadOutlined />} disabled={loading || !total || !!error || keyword.trim() !== filter.keyword} loading={exporting} onClick={() => void exportTasks()}>导出全部（{total}）</Button>
                        <Button icon={<ReloadOutlined />} onClick={() => apply("", null)}>重置</Button>
                    </div>
                </Form>
                {error && <Typography.Text type="danger">{error.message}</Typography.Text>}
                <div className="mt-4">
                    <Table
                        rowKey="id"
                        size="small"
                        loading={loading}
                        columns={columns}
                        dataSource={tasks}
                        scroll={{ x: 2000 }}
                        pagination={{ current: page, pageSize, total, showSizeChanger: true, onChange: (nextPage, nextPageSize) => { setPage(nextPage); setPageSize(nextPageSize); } }}
                    />
                </div>
            <Modal title="生成详情" open={Boolean(detail)} width="min(900px, 92vw)" footer={null} onCancel={() => setDetail(null)} destroyOnHidden>
                {detail && (
                    <Flex vertical gap={12}>
                        <div><Typography.Text strong>Prompt：</Typography.Text>{detail.prompt || "-"}</div>
                        <div><Typography.Text strong>功能：</Typography.Text>{detail.feature || "-"}</div>
                        <div><Typography.Text strong>扣点：</Typography.Text>{detail.credits > 0 ? detail.credits : "-"}</div>
                        <div><Typography.Text strong>上游口径：</Typography.Text>{detail.upstreamBilling || "-"}</div>
                        <div><Typography.Text strong>上游点数：</Typography.Text>{detail.upstreamPoints ?? (detail.costSource === "actual" ? 0 : "-")}</div>
                        <div><Typography.Text strong>上游扣费：</Typography.Text>{formatAmount(detail)}</div>
                        <div><Typography.Text strong>成本来源：</Typography.Text>{costSourceLabel(detail.costSource)}</div>
                        <div><Typography.Text strong>失败原因：</Typography.Text>{detail.error || detail.errorDetail || "-"}</div>
                        <div><Typography.Text strong>请求：</Typography.Text></div>
                        <pre className="max-h-[40vh] whitespace-pre-wrap break-words overflow-auto rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs dark:border-stone-800 dark:bg-stone-950">{detail.requestBody || "-"}</pre>
                        <div><Typography.Text strong>返回：</Typography.Text></div>
                        <pre className="max-h-[40vh] whitespace-pre-wrap break-words overflow-auto rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs dark:border-stone-800 dark:bg-stone-950">{detail.responseBody || "-"}</pre>
                    </Flex>
                )}
            </Modal>
        </main>
    );
}

function csvCell(value: unknown) {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function costSourceLabel(source?: string) {
    const labels: Record<string, string> = { actual: "上游实返", channel: "渠道规则", price: "成本价表" };
    return labels[source || ""] || "-";
}

function imageTaskUrl(item: AdminImageTask) {
    if (item.imageUrl) return item.imageUrl;
    if (item.storageKey?.startsWith("server:")) return `/api/files/${item.storageKey.slice(7)}/content`;
    return "";
}

function statusLabel(value: string) {
    const labels: Record<string, string> = { completed: "完成", failed: "失败", queued: "排队", processing: "生成中", running: "生成中", in_progress: "生成中", cancelled: "取消" };
    return labels[value] || value || "-";
}

function formatTime(value: string) {
    if (!value) return "-";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false });
}

function formatDuration(startedAt: string, completedAt: string) {
    if (!startedAt || !completedAt) return "-";
    const ms = new Date(completedAt).getTime() - new Date(startedAt).getTime();
    if (!Number.isFinite(ms) || ms <= 0) return "-";
    return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`;
}
