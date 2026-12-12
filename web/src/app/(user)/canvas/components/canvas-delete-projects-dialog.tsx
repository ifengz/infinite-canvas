"use client";

import { useState } from "react";
import { App, Modal } from "antd";

import { deleteCanvasProjects } from "@/services/api/canvas-tasks";
import { useAssetStore } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import { useCanvasStore } from "../stores/use-canvas-store";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";

export function CanvasDeleteProjectsDialog({ onDeleted }: { onDeleted?: () => void }) {
    const { message } = App.useApp();
    const [deleting, setDeleting] = useState(false);
    const ids = useCanvasUiStore((state) => state.deleteProjectIds);
    const setDeleteIds = useCanvasUiStore((state) => state.setDeleteProjectIds);
    const removeSelectedIds = useCanvasUiStore((state) => state.removeSelectedProjectIds);
    const deleteProjects = useCanvasStore((state) => state.deleteProjects);
    const cleanupImages = useAssetStore((state) => state.cleanupImages);
    const confirm = async () => {
        if (deleting || !ids.length) return;
        const token = useUserStore.getState().token;
        setDeleting(true);
        try {
            const result = await deleteCanvasProjects(ids);
            if (useUserStore.getState().token !== token) return;
            if (result?.deleted !== true) throw new Error("服务器未确认删除");
            deleteProjects(ids);
            cleanupImages();
            removeSelectedIds(ids);
            setDeleteIds([]);
            onDeleted?.();
        } catch (error) {
            message.error(`删除画布失败：${error instanceof Error ? error.message : "请稍后重试"}`);
        } finally {
            setDeleting(false);
        }
    };

    return (
        <Modal
            title="删除画布？"
            open={ids.length > 0}
            centered
            onCancel={() => { if (!deleting) setDeleteIds([]); }}
            onOk={confirm}
            confirmLoading={deleting}
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            cancelButtonProps={{ disabled: deleting }}
        >
            <p>将删除 {ids.length} 个画布，里面的节点和连线也会一起移除。</p>
        </Modal>
    );
}
