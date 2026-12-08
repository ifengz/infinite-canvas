"use client";

import { useCallback, useEffect, useState } from "react";
import { History, RotateCcw } from "lucide-react";
import { App, Button, Empty, Modal, Spin } from "antd";

import { canvasThemes } from "@/lib/canvas-theme";
import { listCanvasSnapshots, restoreCanvasSnapshot, type CanvasSnapshot } from "@/services/api/canvas-tasks";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import type { CanvasProject } from "../stores/use-canvas-store";

type CanvasHistoryModalProps = {
    open: boolean;
    projectId: string;
    onClose: () => void;
    onRestore: (project: CanvasProject) => void;
};

const pad = (value: number) => String(value).padStart(2, "0");

function formatSnapshotTime(value: string) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatRelativeTime(value: string) {
    const time = Date.parse(value);
    if (Number.isNaN(time)) return "";
    const diff = Date.now() - time;
    if (diff < 0) return "";
    if (diff < 60_000) return "刚刚";
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
    if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
    return "";
}

function formatBytes(value: number) {
    if (!Number.isFinite(value) || value <= 0) return "0 KB";
    if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export function CanvasHistoryModal({ open, projectId, onClose, onRestore }: CanvasHistoryModalProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const token = useUserStore((state) => state.token);
    const { message, modal } = App.useApp();
    const [items, setItems] = useState<CanvasSnapshot[]>([]);
    const [loading, setLoading] = useState(false);
    const [restoringId, setRestoringId] = useState<string | null>(null);

    const load = useCallback(async () => {
        if (!token) {
            setItems([]);
            return;
        }
        setLoading(true);
        try {
            setItems(await listCanvasSnapshots(token, projectId));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "历史版本加载失败");
        } finally {
            setLoading(false);
        }
    }, [message, projectId, token]);

    useEffect(() => {
        if (!open) return;
        void load();
    }, [load, open]);

    const restore = (item: CanvasSnapshot) => {
        modal.confirm({
            title: `回滚到 ${formatSnapshotTime(item.createdAt)} 的版本？`,
            content: "当前画布会被这个版本覆盖。覆盖前的状态会自动存成一条新的历史版本，回滚错了还能再退回来。",
            okText: "回滚",
            cancelText: "取消",
            onOk: async () => {
                if (!token) {
                    message.warning("请先登录后再回滚");
                    return;
                }
                setRestoringId(item.id);
                try {
                    const project = await restoreCanvasSnapshot(token, projectId, item.id);
                    onRestore(project);
                    message.success("已回滚到所选版本");
                    onClose();
                } catch (error) {
                    message.error(error instanceof Error ? error.message : "回滚失败");
                } finally {
                    setRestoringId(null);
                }
            },
        });
    };

    return (
        <Modal
            title={<span className="flex items-center gap-2"><History className="size-4" />历史版本</span>}
            open={open}
            width={620}
            footer={null}
            destroyOnHidden
            onCancel={onClose}
        >
            <p className="mb-3 text-xs opacity-60">画布内容变化后会每隔 5 分钟自动存档一次，最多保留最近 30 个版本。</p>
            {!token ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="登录后才会把画布历史存到服务器" />
            ) : (
                <Spin spinning={loading}>
                    <div className="thin-scrollbar max-h-[52vh] overflow-y-auto">
                        {items.length ? items.map((item, index) => (
                            <div
                                key={item.id}
                                className="flex items-center gap-3 border-b px-1 py-2.5 last:border-b-0"
                                style={{ borderColor: theme.node.stroke }}
                            >
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 text-sm font-medium">
                                        <span>{formatSnapshotTime(item.createdAt)}</span>
                                        {index === 0 ? <span className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: theme.toolbar.itemHover }}>最新</span> : null}
                                    </div>
                                    <div className="mt-0.5 text-xs opacity-55">
                                        {formatRelativeTime(item.createdAt) ? `${formatRelativeTime(item.createdAt)} · ` : ""}
                                        {item.nodes} 个节点 · {formatBytes(item.bytes)}
                                    </div>
                                </div>
                                <Button
                                    size="small"
                                    icon={<RotateCcw className="size-3.5" />}
                                    loading={restoringId === item.id}
                                    disabled={Boolean(restoringId) && restoringId !== item.id}
                                    onClick={() => restore(item)}
                                >
                                    回滚
                                </Button>
                            </div>
                        )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={loading ? "正在加载历史版本" : "还没有历史版本，改动画布后会自动生成"} />}
                    </div>
                </Spin>
            )}
        </Modal>
    );
}
