"use client";

import { App, Alert, Button, DatePicker, Drawer, Flex, Image, Input, Progress, Select, Switch, Table, Tag, Typography } from "antd";
import { useEffect, useState } from "react";
import { desktopAction, desktopDashboard, desktopDetail, type AdminImageTask, type DesktopDashboard, type DesktopDetail } from "@/services/api/admin";
import { useUserStore } from "@/stores/use-user-store";
import { CANVAS_LAYER_CHECKER } from "@/app/(user)/canvas/utils/canvas-layers";

const labels: Record<string, string> = { queued: "排队中", processing: "执行中", completed: "已完成", failed: "失败", cancelled: "已取消" };
const time = (value: string) => value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";
function duration(start: string, end?: string) {
    if (!start) return "—";
    const seconds = Math.max(0, Math.floor(((end ? Date.parse(end) : Date.now()) - Date.parse(start)) / 1000));
    return Math.floor(seconds / 60) + "分" + seconds % 60 + "秒";
}

export default function DesktopPage() {
    const token = useUserStore(state => state.token);
    const { message } = App.useApp();
    const [data, setData] = useState<DesktopDashboard>();
    const [query, setQuery] = useState({ page: 1, keyword: "", date: "", type: "" });
    const [draft, setDraft] = useState<{ address: string; enabled: boolean }>();
    const [selected, setSelected] = useState("");
    const [detail, setDetail] = useState<DesktopDetail>();
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [revision, setRevision] = useState(0);
    const config = draft ?? data;
    const selectedVersion = data?.tasks.items.find(item => item.id === selected)?.updatedAt;

    useEffect(() => {
        if (!token) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        const refresh = async () => {
            try {
                const result = await desktopDashboard(token, query, controller.signal);
                if (controller.signal.aborted) return;
                setData(result);
                setError("");
            } catch (e) {
                if (controller.signal.aborted) return;
                setError(e instanceof Error ? e.message : "获取队列失败");
            }
            timer = setTimeout(refresh, 5000);
        };
        void refresh();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [token, query, revision]);

    useEffect(() => {
        if (!selected || !token) return;
        const controller = new AbortController();
        desktopDetail(token, selected, controller.signal).then(result => {
            if (!controller.signal.aborted) setDetail(result);
        }).catch(e => {
            if (!controller.signal.aborted) { setSelected(""); message.error(e.message); }
        });
        return () => controller.abort();
    }, [token, selected, selectedVersion, revision, message]);

    async function act(action: Parameters<typeof desktopAction>[1], id?: string) {
        if (!config || busy) return;
        setBusy(true);
        try {
            const result = await desktopAction(token, action, { id, address: config.address, enabled: config.enabled });
            message.info(result);
            if (action === "save") setDraft(undefined);
            setRevision(n => n + 1);
        } catch (e) {
            message.error(e instanceof Error ? e.message : "操作失败");
        } finally {
            setBusy(false);
        }
    }

    const item = detail?.task;
    return <Flex vertical gap={20} className="p-5">
        <Flex wrap align="center" gap={12}>
            <Typography.Title level={4} style={{ margin: 0 }}>Gemini Desktop</Typography.Title>
            <Tag color={data?.heartbeat && !error ? "green" : "default"}>{error ? "状态未知" : data?.heartbeat ? "在线" : data?.enabled ? "离线" : "未启用"}</Tag>
            {data?.state}
            <Typography.Text type="secondary">最近心跳 {time(data?.heartbeat || "")}</Typography.Text>
            <Button className="ml-auto" onClick={() => setRevision(n => n + 1)}>刷新</Button>
        </Flex>
        {error && <Alert type="error" title={error} />}
        {data && config && <>
            <Flex wrap align="center" gap={12}>
                <Switch checked={config.enabled} aria-label="启用 Gemini Desktop" onChange={enabled => setDraft({ enabled, address: config.address })} />
                <Input style={{ maxWidth: 340 }} aria-label="桥接地址" placeholder="https://内网地址:19447" value={config.address} onChange={e => setDraft({ address: e.target.value, enabled: config.enabled })} />
                <Button disabled={busy} onClick={() => act("probe")}>测试连接</Button>
                <Button type="primary" disabled={busy || !draft} onClick={() => act("save")}>保存配置</Button>
            </Flex>
            <Flex wrap gap={24}>
                <span>正在执行　{data.active || "—"}</span><span>排队　{Object.keys(data.positions).length}</span>
                <span>今日成功　{data.success}</span><span>今日失败　{data.failed}</span>
                <span>今日平均执行　{data.average ? data.average + " 秒" : "—"}</span>
            </Flex>
        </>}
        <Flex wrap gap={12}>
            <Input.Search allowClear placeholder="用户或任务编号" style={{ width: 260 }} onSearch={keyword => setQuery({ ...query, keyword, page: 1 })} />
            <Select aria-label="任务状态" style={{ width: 130 }} value={query.type} options={[{ value: "", label: "全部状态" }, ...Object.entries(labels).map(([value, label]) => ({ value, label }))]} onChange={type => setQuery({ ...query, type, page: 1 })} />
            <DatePicker placeholder="提交日期" onChange={date => setQuery({ ...query, date: date?.format("YYYY-MM-DD") || "", page: 1 })} />
        </Flex>
        <Table<AdminImageTask> rowKey="id" scroll={{ x: 1050 }} dataSource={data?.tasks.items} loading={!data && !error}
            pagination={{ current: query.page, pageSize: 12, showSizeChanger: false, total: data?.tasks.total, onChange: page => setQuery({ ...query, page }) }}
            columns={[
                { title: "任务编号", width: 170, render: (_, row) => <Typography.Text copyable={{ text: row.id }} title={row.id}>{row.id.slice(-12)}</Typography.Text> },
                { title: "用户", render: (_, row) => row.userDisplayName || row.userId },
                { title: "提交时间", render: (_, row) => time(row.createdAt) },
                { title: "状态与进度", width: 270, render: (_, row) => <div>
                    {labels[row.status] || row.status} {data?.positions[row.id] && "第 " + data.positions[row.id] + " 位"}
                    {row.status === "processing" && <Progress percent={row.progress} size="small" />}
                    <div className="text-xs">{row.error || (["processing", "queued"].includes(row.status) && row.progressNote)}</div>
                </div> },
                { title: "等待", render: (_, row) => duration(row.createdAt, row.startedAt || row.completedAt) },
                { title: "执行", render: (_, row) => duration(row.startedAt, row.completedAt) },
                { title: "操作", render: (_, row) => <Flex gap={8}>
                    <Button type="link" size="small" onClick={() => { setDetail(undefined); setSelected(row.id); }}>{row.status === "completed" ? "查看结果" : "详情"}</Button>
                    {["queued", "processing"].includes(row.status) && <Button size="small" disabled={busy} onClick={() => act("cancel", row.id)}>取消</Button>}
                    {row.status === "failed" && <Button size="small" disabled={busy || !data?.enabled} onClick={() => act("retry", row.id)}>重试</Button>}
                </Flex> },
            ]} />
        <Drawer open={!!selected} onClose={() => { setSelected(""); setDetail(undefined); }} title="任务详情" size={680} loading={!detail}>
            {detail && item && <Flex vertical gap={14}>
                <Typography.Text copyable>{item.id}</Typography.Text>
                <span>{item.userDisplayName} · {labels[item.status]} · {data?.address}</span>
                <span>画布　{detail.project || item.sourceId}　{detail.saved ? "已保存三层" : "尚未确认保存"}</span>
                {item.userId === useUserStore.getState().user?.id && <a href={"/canvas/" + encodeURIComponent(item.sourceId)} target="_blank" rel="noreferrer">打开原画布</a>}
                <span>提交　{time(item.createdAt)}　开始　{time(item.startedAt)}</span>
                <span>等待　{duration(item.createdAt, item.startedAt || item.completedAt)}　执行　{duration(item.startedAt, item.completedAt)}　总耗时　{duration(item.createdAt, item.completedAt)}</span>
                {item.error && <Alert title={item.error} type="error" />}
                <pre className="whitespace-pre-wrap text-xs leading-6">{item.responseBody || item.progressNote}</pre>
                {detail.inputError && <Typography.Text type="secondary">{detail.inputError}</Typography.Text>}
                <div className="grid grid-cols-2 gap-3">
                    {[detail.original, ...(item.imageUrls || [])].map((src, i) => src && <figure key={i}>
                        <figcaption>{["原图", "背景", "中景", "主体"][i]} {i > 0 && item.width + " × " + item.height} · {Math.round((src.length - src.indexOf(",") - 1) * 0.75 / 1024)} KB</figcaption>
                        <Image alt={["原图", "背景", "中景", "主体"][i]} width="100%" src={src} style={CANVAS_LAYER_CHECKER} />
                    </figure>)}
                </div>
            </Flex>}
        </Drawer>
    </Flex>;
}
