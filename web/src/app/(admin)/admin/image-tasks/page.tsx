"use client";

import { EyeOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { App, Button, Card, DatePicker, Flex, Form, Image, Input, Modal, Space, Table, Tabs, Tag, Typography } from "antd";
import { useEffect, useMemo, useState } from "react";

import { fetchAdminAICallLogs, fetchAdminImageTasks, type AdminAICallLog, type AdminImageTask } from "@/services/api/admin";
import { useUserStore } from "@/stores/use-user-store";

export default function AdminRecordPage() {
    const token = useUserStore((state) => state.token);
    const { message } = App.useApp();
    const [tab, setTab] = useState("tasks");
    const [keyword, setKeyword] = useState("");
    const [date, setDate] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [total, setTotal] = useState(0);
    const [tasks, setTasks] = useState<AdminImageTask[]>([]);
    const [logs, setLogs] = useState<AdminAICallLog[]>([]);
    const [loading, setLoading] = useState(false);
    const [taskDetail, setTaskDetail] = useState<AdminImageTask | null>(null);
    const [logDetail, setLogDetail] = useState<{ title: string; value: string } | null>(null);

    const load = async () => {
        if (!token) return;
        setLoading(true);
        try {
            if (tab === "tasks") {
                const result = await fetchAdminImageTasks(token, { keyword, date, page, pageSize });
                setTasks(result.items);
                setTotal(result.total);
            } else {
                const result = await fetchAdminAICallLogs(token, { keyword, page, pageSize });
                setLogs(result.items);
                setTotal(result.total);
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取记录失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void load();
    }, [token, tab, page, pageSize]);

    const reset = () => {
        setKeyword("");
        setDate("");
        setPage(1);
        void load();
    };

    const taskColumns = useMemo(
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
            { title: "状态", dataIndex: "status", width: 100, render: (value: string, item: AdminImageTask) => <Tag color={value === "completed" ? "success" : "error"}>{statusLabel(value)}{item.error ? " · 失败" : ""}</Tag> },
            { title: "操作", key: "actions", width: 80, fixed: "right" as const, render: (_: unknown, item: AdminImageTask) => <Button size="small" icon={<EyeOutlined />} onClick={() => setTaskDetail(item)}>详情</Button> },
        ],
        [],
    );

    const logColumns = useMemo(
        () => [
            { title: "时间", dataIndex: "createdAt", width: 170, render: (value: string) => formatTime(value) },
            { title: "用户", dataIndex: "userDisplayName", width: 150, render: (_: string, item: AdminAICallLog) => item.userDisplayName || item.userId || "-" },
            { title: "接口", dataIndex: "endpoint", width: 170 },
            { title: "模型", dataIndex: "model", width: 180, ellipsis: true },
            { title: "渠道", dataIndex: "channelName", width: 150, ellipsis: true, render: (_: string, item: AdminAICallLog) => item.channelName || item.channelId || "-" },
            { title: "状态", dataIndex: "status", width: 90, render: (status: number, item: AdminAICallLog) => <Tag color={!item.failed && status >= 200 && status < 400 ? "success" : "error"}>{status || "失败"}</Tag> },
            { title: "耗时", dataIndex: "durationMs", width: 110, render: (value: number) => formatDuration(value) },
            { title: "扣点", dataIndex: "credits", width: 80 },
            { title: "操作", key: "actions", width: 180, fixed: "right" as const, render: (_: unknown, item: AdminAICallLog) => (
                <Space size={6}>
                    <Button size="small" icon={<EyeOutlined />} onClick={() => setLogDetail({ title: "请求详情", value: item.requestBody })}>请求</Button>
                    <Button size="small" icon={<EyeOutlined />} onClick={() => setLogDetail({ title: "返回详情", value: item.responseBody || item.error })}>返回</Button>
                </Space>
            ) },
        ],
        [],
    );

    return (
        <main className="p-3 md:p-6">
            <Card variant="borderless">
                <Tabs activeKey={tab} onChange={(key) => { setTab(key); setPage(1); setKeyword(""); setDate(""); }} items={[
                    { key: "tasks", label: "生成记录" },
                    { key: "logs", label: "AI 调用日志" },
                ]} />
                <Form layout="vertical" onFinish={() => { setPage(1); void load(); }}>
                    <div className="flex flex-wrap items-center gap-3">
                        <Input className="min-w-[280px] flex-1 lg:max-w-[460px]" value={keyword} placeholder={tab === "tasks" ? "搜索 prompt、运营、模型或渠道" : "搜索用户、模型、渠道、接口或错误"} onChange={(event) => setKeyword(event.target.value)} />
                        {tab === "tasks" && <DatePicker onChange={(_, value) => { setDate(value || ""); setPage(1); void load(); }} placeholder="按日期筛选" />}
                        <Button htmlType="submit" type="primary" icon={<SearchOutlined />}>查询</Button>
                        <Button icon={<ReloadOutlined />} onClick={reset}>重置</Button>
                    </div>
                </Form>
                <div className="mt-4">
                    {tab === "tasks" ? (
                        <Table
                            rowKey="id"
                            size="small"
                            loading={loading}
                            columns={taskColumns}
                            dataSource={tasks}
                            scroll={{ x: 1200 }}
                            pagination={{ current: page, pageSize, total, showSizeChanger: true, onChange: (nextPage, nextPageSize) => { setPage(nextPage); setPageSize(nextPageSize); } }}
                        />
                    ) : (
                        <Table
                            rowKey="id"
                            size="small"
                            loading={loading}
                            columns={logColumns}
                            dataSource={logs}
                            scroll={{ x: 1200 }}
                            pagination={{ current: page, pageSize, total, showSizeChanger: true, onChange: (nextPage, nextPageSize) => { setPage(nextPage); setPageSize(nextPageSize); } }}
                        />
                    )}
                </div>
            </Card>
            <Modal title="生成详情" open={Boolean(taskDetail)} width="min(900px, 92vw)" footer={null} onCancel={() => setTaskDetail(null)} destroyOnHidden>
                {taskDetail && (
                    <Flex vertical gap={12}>
                        <div><Typography.Text strong>Prompt：</Typography.Text>{taskDetail.prompt || "-"}</div>
                        <div><Typography.Text strong>失败原因：</Typography.Text>{taskDetail.error || taskDetail.errorDetail || "-"}</div>
                        <div><Typography.Text strong>请求：</Typography.Text></div>
                        <pre className="max-h-[40vh] whitespace-pre-wrap break-words overflow-auto rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs dark:border-stone-800 dark:bg-stone-950">{taskDetail.requestBody || "-"}</pre>
                        <div><Typography.Text strong>返回：</Typography.Text></div>
                        <pre className="max-h-[40vh] whitespace-pre-wrap break-words overflow-auto rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs dark:border-stone-800 dark:bg-stone-950">{taskDetail.responseBody || "-"}</pre>
                    </Flex>
                )}
            </Modal>
            <Modal title={logDetail?.title || "AI 调用详情"} open={Boolean(logDetail)} width="min(1100px, 92vw)" footer={null} onCancel={() => setLogDetail(null)} destroyOnHidden>
                <pre className="max-h-[72vh] whitespace-pre-wrap break-words overflow-auto rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs leading-5 dark:border-stone-800 dark:bg-stone-950">{logDetail?.value || "-"}</pre>
            </Modal>
        </main>
    );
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

function formatDuration(value: number) {
    if (!Number.isFinite(value) || value <= 0) return "-";
    return value >= 1000 ? `${(value / 1000).toFixed(2)}s` : `${value}ms`;
}
