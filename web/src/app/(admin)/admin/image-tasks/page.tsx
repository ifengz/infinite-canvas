"use client";

import { EyeOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { App, Button, Card, DatePicker, Flex, Form, Image, Input, Modal, Table, Tag, Typography } from "antd";
import { useEffect, useMemo, useState } from "react";

import { fetchAdminImageTasks, type AdminImageTask } from "@/services/api/admin";
import { useUserStore } from "@/stores/use-user-store";

export default function AdminImageTasksPage() {
    const token = useUserStore((state) => state.token);
    const { message } = App.useApp();
    const [keyword, setKeyword] = useState("");
    const [date, setDate] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [total, setTotal] = useState(0);
    const [tasks, setTasks] = useState<AdminImageTask[]>([]);
    const [loading, setLoading] = useState(false);
    const [detail, setDetail] = useState<AdminImageTask | null>(null);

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

    const columns = useMemo(
        () => [
            { title: "生成图", key: "image", width: 80, render: (_: unknown, item: AdminImageTask) => {
                const url = imageTaskUrl(item);
                return url ? <Image src={url} alt={item.prompt || "生成图"} width={56} height={42} style={{ objectFit: "cover", borderRadius: 6 }} /> : <Typography.Text type="secondary">-</Typography.Text>;
            } },
            { title: "时间", dataIndex: "createdAt", width: 170, render: (value: string) => formatTime(value) },
            { title: "运营", dataIndex: "userDisplayName", width: 140, render: (_: string, item: AdminImageTask) => item.userDisplayName || item.userId || "-" },
            { title: "Prompt", dataIndex: "prompt", ellipsis: true, render: (value: string) => value || "-" },
            { title: "模型", dataIndex: "model", width: 160, ellipsis: true },
            { title: "渠道", dataIndex: "channelName", width: 130, ellipsis: true },
            { title: "接口", dataIndex: "endpoint", width: 160, ellipsis: true },
            { title: "状态", dataIndex: "status", width: 100, render: (value: string, item: AdminImageTask) => <Tag color={value === "completed" ? "success" : "error"}>{statusLabel(value)}{item.error ? " · 失败" : ""}</Tag> },
            { title: "耗时", key: "duration", width: 100, render: (_: unknown, item: AdminImageTask) => formatDuration(item.startedAt, item.completedAt) },
            { title: "扣点", dataIndex: "credits", width: 80 },
            { title: "上游扣费", key: "amountCny", width: 100, render: (_: unknown, item: AdminImageTask) => formatAmount(item) },
            { title: "详情", key: "actions", width: 80, fixed: "right" as const, render: (_: unknown, item: AdminImageTask) => <Button size="small" icon={<EyeOutlined />} onClick={() => setDetail(item)}>详情</Button> },
        ],
        [],
    );

    return (
        <main className="p-3 md:p-6">
            <Card variant="borderless">
                <Form layout="vertical" onFinish={() => { setPage(1); void loadTasks(); }}>
                    <div className="flex flex-wrap items-center gap-3">
                        <Input className="min-w-[280px] flex-1 lg:max-w-[460px]" value={keyword} placeholder="搜索 prompt、运营、模型或渠道" onChange={(event) => setKeyword(event.target.value)} />
                        <DatePicker onChange={(_, value) => { setDate(value || ""); setPage(1); void loadTasks(); }} placeholder="按日期筛选" />
                        <Button htmlType="submit" type="primary" icon={<SearchOutlined />}>查询</Button>
                        <Button icon={<ReloadOutlined />} onClick={() => { setKeyword(""); setDate(""); setPage(1); void loadTasks(); }}>重置</Button>
                    </div>
                </Form>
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
            <Modal title="生成详情" open={Boolean(detail)} width="min(900px, 92vw)" footer={null} onCancel={() => setDetail(null)} destroyOnHidden>
                {detail && (
                    <Flex vertical gap={12}>
                        <div><Typography.Text strong>Prompt：</Typography.Text>{detail.prompt || "-"}</div>
                        <div><Typography.Text strong>扣点：</Typography.Text>{detail.credits > 0 ? detail.credits : "-"}</div>
                        <div><Typography.Text strong>上游扣费：</Typography.Text>{formatAmount(detail)}</div>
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

function formatAmount(item: AdminImageTask) {
    if (item.workflowRef) return "工作流计费";
    if (item.amountCny > 0) return `¥${item.amountCny.toFixed(4)}`;
    return "-";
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
