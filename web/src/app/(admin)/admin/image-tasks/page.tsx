"use client";

import { DownloadOutlined, EyeOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { App, Button, Card, DatePicker, Flex, Form, Image, Input, Modal, Table, Tag, Tooltip, Typography } from "antd";
import type { Dayjs } from "dayjs";
import { useEffect, useMemo, useRef, useState } from "react";

import { adminImageMediaUrl, adminImageThumbUrl, fetchAdminImageTask, fetchAdminImageTasks, fetchAdminImageTasksExport, type AdminImageTask } from "@/services/api/admin";
import { useUserStore } from "@/stores/use-user-store";

function TaskImage({ item }: { item: AdminImageTask }) {
    const [failed, setFailed] = useState(false);
    const direct = failed && item.imageUrl;
    return (
        <Image
            src={direct || adminImageThumbUrl(item.id)}
            preview={{ src: direct || adminImageMediaUrl(item.id) }}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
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
    const token = useUserStore((state) => state.token);
    const { message } = App.useApp();
    const [keyword, setKeyword] = useState("");
    const [date, setDate] = useState("");
    const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [total, setTotal] = useState(0);
    const [tasks, setTasks] = useState<AdminImageTask[]>([]);
    const [loading, setLoading] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [detail, setDetail] = useState<AdminImageTask | null>(null);
    const [detailLoadingId, setDetailLoadingId] = useState("");
    const detailLoadingRef = useRef(false);

    const loadTasks = async () => {
        if (!token) return;
        setLoading(true);
        try {
            const result = await fetchAdminImageTasks(token, { keyword, date, page, pageSize });
            setTasks(result.items);
            setTotal(result.total);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取生成记录失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void loadTasks();
    }, [token, page, pageSize]);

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
            const from = range?.[0]?.format("YYYY-MM-DD");
            const to = range?.[1]?.format("YYYY-MM-DD");
            const items = await fetchAdminImageTasksExport(token, { keyword, date, from, to });
            const header = ["ID", "时间", "运营", "用户ID", "Prompt", "模型", "渠道", "渠道ID", "接口", "状态", "失败原因", "失败详情", "扣点", "上游口径", "上游点数", "上游扣费", "成本来源", "工作流引用", "生成图地址", "MIME", "宽", "高", "字节数", "来源", "来源ID", "节点ID", "生成类型", "开始时间", "完成时间", "耗时", "请求体", "返回体"];
            const rows = items.map((item) => {
                const rawUrl = imageTaskUrl(item);
                let imageUrl = "";
                if (rawUrl) {
                    try { imageUrl = new URL(rawUrl, window.location.origin).toString(); } catch { imageUrl = rawUrl; }
                }
                return [
                    item.id, item.createdAt, item.userDisplayName || item.userId, item.userId, item.prompt, item.model,
                    item.channelName, item.channelId ?? "", item.endpoint, statusLabel(item.status), item.error || item.errorDetail || "",
                    item.errorDetail || "", item.credits, item.upstreamBilling || "", item.upstreamPoints || "", item.amountCny > 0 ? item.amountCny : "", costSourceLabel(item.costSource), item.workflowRef || "", imageUrl,
                    item.mimeType || "", item.width || "", item.height || "", item.bytes || "", item.source || "", item.sourceId || "",
                    item.nodeId || "", item.generationType || "", item.startedAt || "", item.completedAt || "",
                    formatDuration(item.startedAt, item.completedAt), item.requestBody || "", item.responseBody || "",
                ];
            });
            const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
            const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            const stamp = new Date().toISOString().slice(0, 10);
            link.download = `生成记录_${stamp}.csv`;
            link.click();
            URL.revokeObjectURL(url);
            message.success(`已导出 ${items.length} 条生成记录`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导出失败");
        } finally {
            setExporting(false);
        }
    };

    const columns = useMemo(
        () => [
            { title: "生成图", key: "image", width: 80, render: (_: unknown, item: AdminImageTask) => item.hasImage ? (
                <TaskImage key={item.id + item.imageUrl} item={item} />
            ) : <Typography.Text type="secondary">-</Typography.Text> },
            { title: "时间", dataIndex: "createdAt", width: 170, render: (value: string) => formatTime(value) },
            { title: "运营", dataIndex: "userDisplayName", width: 140, render: (_: string, item: AdminImageTask) => item.userDisplayName || item.userId || "-" },
            { title: "Prompt", dataIndex: "prompt", ellipsis: true, render: (value: string) => value || "-" },
            { title: "模型", dataIndex: "model", width: 160, ellipsis: true },
            { title: "渠道", dataIndex: "channelName", width: 130, ellipsis: true },
            { title: "接口", dataIndex: "endpoint", width: 160, ellipsis: true },
            { title: "状态", dataIndex: "status", width: 100, render: (value: string, item: AdminImageTask) => <Tag color={value === "completed" ? "success" : "error"}>{statusLabel(value)}{item.error ? " · 失败" : ""}</Tag> },
            { title: "耗时", key: "duration", width: 100, render: (_: unknown, item: AdminImageTask) => formatDuration(item.startedAt, item.completedAt) },
            { title: "扣点", dataIndex: "credits", width: 80 },
            { title: "上游口径", key: "upstreamBilling", width: 190, ellipsis: true, render: (_: unknown, item: AdminImageTask) => item.upstreamBilling || "-" },
            { title: "上游扣费", key: "amountCny", width: 110, render: (_: unknown, item: AdminImageTask) => <Tooltip title={`成本来源：${costSourceLabel(item.costSource)}`}>{formatAmount(item)}</Tooltip> },
            { title: "详情", key: "actions", width: 80, fixed: "right" as const, render: (_: unknown, item: AdminImageTask) => <Button size="small" icon={<EyeOutlined />} loading={detailLoadingId === item.id} onClick={() => void openDetail(item.id)}>详情</Button> },
        ],
        [detailLoadingId],
    );

    return (
        <main className="p-3 md:p-6">
            <Card variant="borderless">
                <Form layout="vertical" onFinish={() => { setPage(1); void loadTasks(); }}>
                    <div className="flex flex-wrap items-center gap-3">
                        <Input className="min-w-[280px] flex-1 lg:max-w-[460px]" value={keyword} placeholder="搜索 prompt、运营、模型或渠道" onChange={(event) => setKeyword(event.target.value)} />
                        <DatePicker onChange={(_, value) => { setDate(value || ""); setPage(1); void loadTasks(); }} placeholder="按日期筛选" />
                        <DatePicker.RangePicker value={range} onChange={(value) => setRange(value?.[0] && value?.[1] ? [value[0], value[1]] : null)} placeholder={["开始日期", "结束日期"]} />
                        <Button htmlType="submit" type="primary" icon={<SearchOutlined />}>查询</Button>
                        <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportTasks()}>导出全部</Button>
                        <Button icon={<ReloadOutlined />} onClick={() => { setKeyword(""); setDate(""); setRange(null); setPage(1); void loadTasks(); }}>重置</Button>
                    </div>
                </Form>
                <div className="mt-4">
                    <Table
                        rowKey="id"
                        size="small"
                        loading={loading}
                        columns={columns}
                        dataSource={tasks}
                        scroll={{ x: 1900 }}
                        pagination={{ current: page, pageSize, total, showSizeChanger: true, onChange: (nextPage, nextPageSize) => { setPage(nextPage); setPageSize(nextPageSize); } }}
                    />
                </div>
            </Card>
            <Modal title="生成详情" open={Boolean(detail)} width="min(900px, 92vw)" footer={null} onCancel={() => setDetail(null)} destroyOnHidden>
                {detail && (
                    <Flex vertical gap={12}>
                        <div><Typography.Text strong>Prompt：</Typography.Text>{detail.prompt || "-"}</div>
                        <div><Typography.Text strong>扣点：</Typography.Text>{detail.credits > 0 ? detail.credits : "-"}</div>
                        <div><Typography.Text strong>上游口径：</Typography.Text>{detail.upstreamBilling || "-"}</div>
                        <div><Typography.Text strong>上游点数：</Typography.Text>{detail.upstreamPoints ? detail.upstreamPoints : "-"}</div>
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

function formatAmount(item: AdminImageTask) {
    if (item.workflowRef) return "工作流计费";
    if (item.amountCny > 0) return `¥${item.amountCny.toFixed(4)}`;
    return "-";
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
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formatDuration(startedAt: string, completedAt: string) {
    if (!startedAt || !completedAt) return "-";
    const ms = new Date(completedAt).getTime() - new Date(startedAt).getTime();
    if (!Number.isFinite(ms) || ms <= 0) return "-";
    return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`;
}
