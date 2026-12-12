"use client";

import { DownloadOutlined, EyeOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { App, Button, Card, DatePicker, Flex, Form, Input, Modal, Table, Tag, Tooltip, Typography } from "antd";
import { useMemo, useState } from "react";
import { costAmount, formatAmount, useAdminTasks } from "../use-admin-tasks";

import { fetchAdminVideoTasks, fetchAdminVideoTasksExport, type AdminVideoTask } from "@/services/api/admin";

export default function AdminVideoTasksPage() {
    const { token, keyword, setKeyword, range, apply, filter, page, setPage, pageSize, setPageSize, tasks, total, loading, error } = useAdminTasks("video", fetchAdminVideoTasks);
    const { message } = App.useApp();
    const [exporting, setExporting] = useState(false);
    const [detail, setDetail] = useState<AdminVideoTask | null>(null);

    const exportTasks = async () => {
        setExporting(true);
        try {
            const items = await fetchAdminVideoTasksExport(token, filter, total);
            const header = ["ID", "时间", "运营", "用户ID", "模型", "渠道", "状态", "秒数", "尺寸", "扣点", "上游口径", "上游点数", "上游扣费", "成本来源", "失败原因", "视频地址", "来源", "来源ID", "开始时间", "完成时间", "请求体", "返回体"];
            const rows = items.map((item) => [
                item.id, item.createdAt, item.userDisplayName || item.userId, item.userId, item.model, item.channelName,
                statusLabel(item.status), item.seconds || "", item.size || "", item.credits, item.upstreamBilling || "",
                item.upstreamPoints ?? (item.costSource === "actual" ? 0 : ""), costAmount(item), costSourceLabel(item.costSource),
                item.error || item.errorDetail || "", item.videoUrl || "", item.source || "", item.source_id || "",
                item.startedAt || "", item.completedAt || "", item.requestBody || "", item.responseBody || "",
            ]);
            const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
            const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `视频生成记录_${new Date().toISOString().slice(0, 10)}.csv`;
            link.click();
            URL.revokeObjectURL(url);
            message.success(`已导出 ${items.length} 条视频记录`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导出失败");
        } finally {
            setExporting(false);
        }
    };

    const columns = useMemo(
        () => [
            { title: "时间", dataIndex: "createdAt", width: 170, render: (value: string) => formatTime(value) },
            { title: "运营", dataIndex: "userDisplayName", width: 140, render: (_: string, item: AdminVideoTask) => item.userDisplayName || item.userId || "-" },
            { title: "模型", dataIndex: "model", width: 160, ellipsis: true },
            { title: "渠道", dataIndex: "channelName", width: 130, ellipsis: true },
            { title: "状态", dataIndex: "status", width: 100, render: (value: string) => <Tag color={value === "completed" ? "success" : value === "failed" ? "error" : "processing"}>{statusLabel(value)}</Tag> },
            { title: "秒数", dataIndex: "seconds", width: 80, render: (value: string) => value || "-" },
            { title: "尺寸", dataIndex: "size", width: 110, render: (value: string) => value || "-" },
            { title: "扣点", dataIndex: "credits", width: 80 },
            { title: "上游口径", key: "upstreamBilling", width: 190, ellipsis: true, render: (_: unknown, item: AdminVideoTask) => item.upstreamBilling || "-" },
            { title: "上游扣费", key: "amountCny", width: 110, render: (_: unknown, item: AdminVideoTask) => <Tooltip title={`成本来源：${costSourceLabel(item.costSource)}`}>{formatAmount(item)}</Tooltip> },
            { title: "详情", key: "actions", width: 80, fixed: "right" as const, render: (_: unknown, item: AdminVideoTask) => <Button size="small" icon={<EyeOutlined />} onClick={() => setDetail(item)}>详情</Button> },
        ],
        [],
    );

    return (
        <main className="p-3 md:p-6">
            <Card variant="borderless">
                <Form layout="vertical" onFinish={() => apply(keyword, range)}>
                    <div className="flex flex-wrap items-center gap-3">
                        <Input className="min-w-[280px] flex-1 lg:max-w-[460px]" value={keyword} placeholder="搜索运营、模型或渠道" onChange={(event) => setKeyword(event.target.value)} />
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
                        scroll={{ x: 1600 }}
                        pagination={{ current: page, pageSize, total, showSizeChanger: true, onChange: (nextPage, nextPageSize) => { setPage(nextPage); setPageSize(nextPageSize); } }}
                    />
                </div>
            </Card>
            <Modal title="视频生成详情" open={Boolean(detail)} width="min(900px, 92vw)" footer={null} onCancel={() => setDetail(null)} destroyOnHidden>
                {detail && (
                    <Flex vertical gap={12}>
                        <div><Typography.Text strong>模型：</Typography.Text>{detail.model || "-"}　<Typography.Text strong>渠道：</Typography.Text>{detail.channelName || "-"}</div>
                        <div><Typography.Text strong>扣点：</Typography.Text>{detail.credits > 0 ? detail.credits : "-"}</div>
                        <div><Typography.Text strong>上游口径：</Typography.Text>{detail.upstreamBilling || "-"}</div>
                        <div><Typography.Text strong>上游点数：</Typography.Text>{detail.upstreamPoints ?? (detail.costSource === "actual" ? 0 : "-")}</div>
                        <div><Typography.Text strong>上游扣费：</Typography.Text>{formatAmount(detail)}</div>
                        <div><Typography.Text strong>成本来源：</Typography.Text>{costSourceLabel(detail.costSource)}</div>
                        <div><Typography.Text strong>失败原因：</Typography.Text>{detail.error || detail.errorDetail || "-"}</div>
                        {detail.videoUrl ? <div><Typography.Text strong>视频地址：</Typography.Text><Typography.Text copyable>{detail.videoUrl}</Typography.Text></div> : null}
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

function statusLabel(value: string) {
    const labels: Record<string, string> = { completed: "完成", failed: "失败", queued: "排队", processing: "生成中", running: "生成中", in_progress: "生成中", cancelled: "取消", canceled: "取消", unknown: "未知" };
    return labels[value] || value || "-";
}

function formatTime(value: string) {
    if (!value) return "-";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}
