import type { CanvasProject } from "@/app/(user)/canvas/stores/use-canvas-store";
import { apiGet, apiPost } from "@/services/api/request";
import { useUserStore } from "@/stores/use-user-store";

export async function listCanvasProjects(token: string, id?: string) {
    return apiGet<CanvasProject[]>("/api/v1/canvas/projects", id ? { id } : undefined, token);
}

export async function listCanvasProjectIds(token: string) {
    const ids = await apiGet<string[]>("/api/v1/canvas/projects", { idsOnly: 1 }, token);
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string" && id)) throw new Error("画布项目编号响应无效");
    return ids;
}

export async function saveCanvasProject(
    token: string,
    project: CanvasProject,
    baseUpdatedAt: string,
) {
    return apiPost<CanvasProject>(
        "/api/v1/canvas/projects",
        { data: project, baseUpdatedAt },
        token,
    );
}

export async function syncCanvasProjects(
    token: string,
    projects: CanvasProject[],
) {
    return apiPost<CanvasProject[]>(
        "/api/v1/canvas/projects/sync",
        { projects },
        token,
    );
}

export async function stopCanvasTask(kind: "image" | "video" | "audio", id: string, workflow: boolean, source: "canvas" | "video-workbench" = "canvas", signal?: AbortSignal) {
    const token = useUserStore.getState().token;
    if (!token) throw new Error("请先登录后再停止云端任务");
    return apiPost<{ stopped: boolean }>("/api/v1/canvas/tasks/stop", { kind, id, workflow, source }, token, signal);
}

export type CanvasSnapshot = {
    id: string;
    projectId: string;
    hash: string;
    bytes: number;
    nodes: number;
    createdAt: string;
};

export async function listCanvasSnapshots(token: string, projectId: string) {
    return apiGet<CanvasSnapshot[]>(
        `/api/v1/canvas/projects/${encodeURIComponent(projectId)}/snapshots`,
        undefined,
        token,
    );
}

export async function restoreCanvasSnapshot(
    token: string,
    projectId: string,
    snapshotId: string,
) {
    return apiPost<CanvasProject>(
        `/api/v1/canvas/projects/${encodeURIComponent(projectId)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
        {},
        token,
    );
}

export async function deleteCanvasProjects(ids: string[]) {
    const token = useUserStore.getState().token;
    const projectIds = Array.from(
        new Set(ids.map((id) => id.trim()).filter(Boolean)),
    );
    if (!token || !projectIds.length) return;
    return apiPost<{ deleted: boolean }>(
        "/api/v1/canvas/projects/delete",
        { ids: projectIds },
        token,
    );
}
