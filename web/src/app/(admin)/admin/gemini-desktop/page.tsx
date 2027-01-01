"use client";

import { ReloadOutlined } from "@ant-design/icons";
import { ProTable, type ProColumns } from "@ant-design/pro-components";
import { App, Alert, Button, Card, DatePicker, Divider, Drawer, Flex, Image, Input, Progress, Select, Switch, Tag, Typography } from "antd";
import { useEffect, useRef, useState } from "react";
import { desktopAction, desktopDashboard, desktopDetail, type AdminImageTask, type DesktopDashboard, type DesktopDetail } from "@/services/api/admin";
import { useUserStore } from "@/stores/use-user-store";
import { CANVAS_LAYER_CHECKER } from "@/app/(user)/canvas/utils/canvas-layers";

const labels: Record<string, string> = { queued: "排队中", processing: "执行中", completed: "已完成", failed: "失败", cancelled: "已取消" };
const statusColors: Record<string, string> = { queued: "default", processing: "processing", completed: "success", failed: "error", cancelled: "default" };
const time = (value: string) => value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";
const clock = (value: string) => value ? new Date(value).toLocaleTimeString("zh-CN", { hour12: false }) : "";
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
    const [keywordDraft, setKeywordDraft] = useState("");
    const [addressDraft, setAddressDraft] = useState<string | null>(null);
    const [selected, setSelected] = useState("");
    const [detail, setDetail] = useState<DesktopDetail>();
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);
    const [probing, setProbing] = useState(false);
    const [revision, setRevision] = useState(0);
    const syncSeq = useRef(0);
    const selectedVersion = data?.tasks.items.find(item => item.id === selected)?.updatedAt;
    const address = addressDraft ?? data?.address ?? "";
    const addressDirty = Boolean(data) && address.trim() !== data?.address;

    useEffect(() => {
        if (!token) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        let active = true;
        const refresh = async () => {
            let delay = 10000;
            const seq = syncSeq.current;
            try {
                const result = await desktopDashboard(token, query, controller.signal);
                if (!active) return;
                if (seq === syncSeq.current) {
                    setData(result);
                    setError("");
                    if (result.active || Object.keys(result.positions).length > 0 || (result.enabled && result.state === "检测中")) delay = 2000;
                }
            } catch (e) {
                if (!active || controller.signal.aborted) return;
                if (seq === syncSeq.current) setError(e instanceof Error ? e.message : "获取队列失败");
            }
            if (active) timer = setTimeout(refresh, delay);
        };
        void refresh();
        return () => { active = false; controller.abort(); clearTimeout(timer); };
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

    async function saveConfig(next: { enabled: boolean; address: string }, optimistic: Partial<DesktopDashboard>) {
        if (!token || !data || saving) return;
        const previous = data;
        syncSeq.current += 1;
        setSaving(true);
        setData({ ...data, ...optimistic });
        try {
            await desktopAction(token, "save", next);
            setAddressDraft(null);
            setRevision(n => n + 1);
        } catch (e) {
            setData(current => current ? {
                ...current,
                enabled: previous.enabled,
                address: previous.address,
                online: previous.online,
                state: previous.state,
                checkedAt: previous.checkedAt,
            } : previous);
            message.error(e instanceof Error ? e.message : "保存失败");
        } finally {
            setSaving(false);
        }
    }

    function toggleEnabled(enabled: boolean) {
        if (!data || saving) return;
        const nextAddress = address.trim();
        void saveConfig(
            { address: nextAddress, enabled },
            enabled
                ? { enabled: true, address: nextAddress, online: false, state: "检测中", checkedAt: "" }
                : { enabled: false, address: nextAddress, online: false, state: "未启用", checkedAt: "" },
        );
    }

    function saveAddress() {
        if (!data || saving || !addressDirty) return;
        const nextAddress = address.trim();
        void saveConfig(
            { address: nextAddress, enabled: data.enabled },
            { address: nextAddress, online: false, state: data.enabled ? "检测中" : "未启用", checkedAt: "" },
        );
    }

    async function probe() {
        if (!token || !data || probing || saving || addressDirty) return;
        setProbing(true);
        try {
            const state = await desktopAction(token, "probe", { address: data.address });
            message.success(state === "空闲" ? "连接成功，桥接空闲" : `连接成功：${state}`);
        } catch (e) {
            message.error(e instanceof Error ? e.message : "连接失败");
        } finally {
            setProbing(false);
            setRevision(n => n + 1);
        }
    }

    async function act(action: "cancel" | "retry", id: string) {
        if (!data || saving) return;
        setSaving(true);
        try {
            const result = await desktopAction(token, action, { id, address: data.address, enabled: data.enabled });
            message.info(result);
            setRevision(n => n + 1);
        } catch (e) {
            message.error(e instanceof Error ? e.message : "操作失败");
        } finally {
            setSaving(false);
        }
    }

    const enabled = data?.enabled === true;
    const checking = enabled && data?.state === "检测中";
    const online = enabled && data?.online === true;
    const status = !data
        ? { color: "processing", text: "加载中" }
        : checking
        ? { color: "processing", text: "检测中" }
        : !enabled
        ? { color: "default", text: "未启用" }
        : online
        ? { color: "success", text: "在线" }
        : { color: "error", text: "离线" };
    const statusDetail = !data || !enabled
        ? ""
        : checking
        ? "正在检测桥接状态…"
        : `${data.state}${data.checkedAt ? ` · 检测于 ${clock(data.checkedAt)}` : ""}`;
    const statusDanger = enabled && !online && !checking;
    const metrics: [string, string][] = [
        ["正在执行", data?.active || "—"],
        ["排队", data ? String(Object.keys(data.positions).length) : "—"],
        ["今日成功", data ? String(data.success) : "—"],
        ["今日失败", data ? String(data.failed) : "—"],
        ["今日平均执行", data?.average ? `${data.average} 秒` : "—"],
    ];
    const columns: ProColumns<AdminImageTask>[] = [
        { title: "任务编号", width: 150, render: (_, row) => <Typography.Text copyable={{ text: row.id }} title={row.id}>{row.id.slice(-12)}</Typography.Text> },
        { title: "用户", width: 130, ellipsis: true, render: (_, row) => row.userDisplayName || row.userId || "-" },
        { title: "最近提交", width: 170, render: (_, row) => time(row.createdAt) },
        { title: "状态与进度", width: 250, render: (_, row) => <div>
            <Flex align="center" gap={6} wrap>
                <Tag color={statusColors[row.status] || "default"} style={{ marginInlineEnd: 0 }}>{labels[row.status] || row.status}</Tag>
                {data?.positions[row.id] ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>第 {data.positions[row.id]} 位</Typography.Text> : null}
            </Flex>
            {row.status === "processing" && <Progress percent={row.progress} size="small" />}
            {(row.error || (["processing", "queued"].includes(row.status) && row.progressNote)) ? <div className="text-xs">{row.error || row.progressNote}</div> : null}
        </div> },
        { title: "本次等待", width: 90, render: (_, row) => duration(row.createdAt, row.startedAt || row.completedAt) },
        { title: "本次执行", width: 90, render: (_, row) => duration(row.startedAt, row.completedAt) },
        { title: "操作", width: 170, fixed: "right", render: (_, row) => <Flex gap={4} wrap>
            <Button type="link" size="small" style={{ paddingInline: 4 }} onClick={() => { setDetail(undefined); setSelected(row.id); }}>{row.status === "completed" ? "查看结果" : "详情"}</Button>
            {["queued", "processing"].includes(row.status) && <Button type="link" size="small" danger style={{ paddingInline: 4 }} disabled={saving} onClick={() => act("cancel", row.id)}>取消</Button>}
            {row.status === "failed" && <Button type="link" size="small" style={{ paddingInline: 4 }} disabled={saving || !data?.enabled} onClick={() => act("retry", row.id)}>重试</Button>}
        </Flex> },
    ];
    const item = detail?.task;
    const imageTitles = ["原图", ...(detail?.layerTitles || [])];
    // 恢复会重新计时，历史任务只能从第一条带时间的阶段记录核对跨度。
    const firstStage = item?.responseBody?.split(" ", 1)[0];

    return <main className="p-3 md:px-6">
        <Flex vertical gap={16}>
            <Card variant="borderless">
                <Flex vertical gap={14}>
                    <Flex align="center" justify="space-between" gap={12} wrap>
                        <Flex align="center" gap={10} wrap>
                            <Switch checked={enabled} loading={saving} disabled={!data} aria-label="启用桌面拆层" onChange={toggleEnabled} />
                            <Typography.Text strong>启用桌面拆层</Typography.Text>
                            <Tag color={status.color} style={{ marginInlineEnd: 0 }}>{status.text}</Tag>
                            {statusDetail && <Typography.Text type={statusDanger ? "danger" : "secondary"} style={{ fontSize: 13 }}>{statusDetail}</Typography.Text>}
                        </Flex>
                        <Button icon={<ReloadOutlined />} onClick={() => setRevision(n => n + 1)}>刷新</Button>
                    </Flex>
                    <Flex align="center" gap={8} wrap>
                        <label htmlFor="desktop-address" style={{ flexShrink: 0 }}><Typography.Text>桥接地址</Typography.Text></label>
                        <Input id="desktop-address" className="min-w-[200px] flex-1 md:max-w-[420px]" placeholder="https://内网IP:19447" value={address}
                            disabled={!data || saving} onChange={e => setAddressDraft(e.target.value)} onPressEnter={saveAddress} />
                        <Button disabled={!addressDirty || saving} loading={saving} onClick={saveAddress}>保存地址</Button>
                        <Button loading={probing} disabled={!data || addressDirty || saving} onClick={probe}>测试连接</Button>
                        {addressDirty && <Typography.Text type="secondary" style={{ fontSize: 12 }}>先保存地址，再测试连接</Typography.Text>}
                    </Flex>
                    <Divider style={{ margin: "2px 0" }} />
                    <Flex wrap gap={32} style={{ fontVariantNumeric: "tabular-nums" }}>
                        {metrics.map(([label, value]) => <Flex key={label} vertical gap={2}>
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>{label}</Typography.Text>
                            <Typography.Text strong style={{ fontSize: 16, lineHeight: "22px" }}>{value}</Typography.Text>
                        </Flex>)}
                    </Flex>
                </Flex>
            </Card>
            {error && <Alert type="error" showIcon title={error} />}
            <ProTable<AdminImageTask>
                rowKey="id"
                scroll={{ x: 1050 }}
                columns={columns}
                dataSource={data?.tasks.items ?? []}
                loading={!data && !error}
                search={false}
                defaultSize="middle"
                tableLayout="fixed"
                cardProps={{ variant: "borderless" }}
                headerTitle={<Flex align="center" gap={8}>
                    <Typography.Text strong>拆层任务</Typography.Text>
                    <Tag>{data?.tasks.total ?? 0} 条</Tag>
                </Flex>}
                options={{ density: true, setting: true, reload: () => setRevision(n => n + 1) }}
                toolBarRender={() => [
                    <Input.Search key="keyword" allowClear placeholder="用户或任务编号" style={{ width: 240 }} value={keywordDraft} onChange={e => setKeywordDraft(e.target.value)} onSearch={keyword => { setKeywordDraft(keyword); setQuery({ ...query, keyword, page: 1 }); }} />,
                    <Select key="type" aria-label="任务状态" style={{ width: 130 }} value={query.type} options={[{ value: "", label: "全部状态" }, ...Object.entries(labels).map(([value, label]) => ({ value, label }))]} onChange={type => setQuery({ ...query, type, page: 1 })} />,
                    <DatePicker key="date" placeholder="提交日期" onChange={date => setQuery({ ...query, date: date?.format("YYYY-MM-DD") || "", page: 1 })} />,
                ]}
                pagination={{ current: query.page, pageSize: 12, showSizeChanger: false, total: data?.tasks.total ?? 0, showTotal: total => `共 ${total} 条`, onChange: page => setQuery({ ...query, page }) }}
            />
        </Flex>
        <Drawer open={!!selected} onClose={() => { setSelected(""); setDetail(undefined); }} title="任务详情" size={680} loading={!detail}>
            {detail && item && <Flex vertical gap={14}>
                <Typography.Text copyable>{item.id}</Typography.Text>
                <span>{item.userDisplayName} · {labels[item.status]} · {data?.address}</span>
                <span>画布　{detail.project || item.sourceId}　{detail.saved ? `已保存 ${item.imageUrls?.length} 层` : "尚未确认保存"}
                    {!detail.saved && item.status === "completed" && <Button type="link" size="small" onClick={() => setRevision(n => n + 1)}>重新核对</Button>}
                </span>
                {item.userId === useUserStore.getState().user?.id && <a href={"/canvas/" + encodeURIComponent(item.sourceId)} target="_blank" rel="noreferrer">打开原画布</a>}
                <span>本次提交　{time(item.createdAt)}　开始　{time(item.startedAt)}</span>
                <span>本次等待　{duration(item.createdAt, item.startedAt || item.completedAt)}　执行　{duration(item.startedAt, item.completedAt)}　合计　{duration(item.createdAt, item.completedAt)}</span>
                {firstStage && Date.parse(firstStage) < Date.parse(item.createdAt) && <span>首次记录　{time(firstStage)}　含中断耗时　{duration(firstStage, item.completedAt)}</span>}
                {item.error && <Alert title={item.error} type="error" />}
                <pre className="whitespace-pre-wrap text-xs leading-6">{item.responseBody || item.progressNote}</pre>
                {detail.inputError && <Typography.Text type="secondary">{detail.inputError}</Typography.Text>}
                <div className="grid grid-cols-2 gap-3">
                    {[detail.original, ...(item.imageUrls || [])].map((src, i) => src && <figure key={i}>
                        <figcaption>{imageTitles[i] || `图层 ${i}`} {i > 0 && item.width + " × " + item.height} · {Math.round((src.length - src.indexOf(",") - 1) * 0.75 / 1024)} KB</figcaption>
                        <Image alt={imageTitles[i] || `图层 ${i}`} width="100%" src={src} style={CANVAS_LAYER_CHECKER} />
                    </figure>)}
                </div>
            </Flex>}
        </Drawer>
    </main>;
}
