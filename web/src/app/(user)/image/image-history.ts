import { nanoid } from "nanoid";

type HistoryIdentity = {
    id: string;
    task?: { parent_task_id?: string };
    workflowTaskId?: string;
    workflowId?: string;
};

const batchPattern = /^(batch_[\w-]{21})_\d+(?::\d+)?$/;

export function batchTaskIds(count: number) {
    const batch = nanoid();
    return Array.from({ length: count }, (_, index) => count === 1 ? batch : `batch_${batch}_${index}`);
}

export function historyGroupId(item: HistoryIdentity) {
    const batch = batchPattern.exec(item.id);
    if (batch) return batch[1];
    if (item.task?.parent_task_id) return item.task.parent_task_id;
    return item.workflowTaskId && item.workflowTaskId !== item.workflowId ? item.workflowTaskId : item.id;
}

export function reuseCount(items: { id: string; config: { count?: string } }[]) {
    if (!batchPattern.test(items[0].id)) return items[0].config.count;
    const tasks = new Set(items.map((item) => item.id.split(":")[0]));
    return String(Math.max(tasks.size, ...items.map((item) => Number(item.config.count) || 1)));
}

export function retryCount(item: { id: string; config: { count?: string } }) {
    return batchPattern.test(item.id) ? 1 : Number(item.config.count) || 1;
}

export function matchesCategory(ids: string[], categoryId: string | null) {
    return categoryId ? ids.includes(categoryId) : ids.length === 0;
}

export function findReviewLogImage<TImage extends { dataUrl: string; storageKey?: string }, TLog extends { status: string; createdAt: number; prompt: string; references: Array<{ storageKey?: string; dataUrl?: string }>; images: TImage[] }>(
    logs: TLog[],
    prompt: string,
    refs: Array<{ storageKey?: string; dataUrl?: string }>,
): TLog | null {
    if (!refs.length) return null;
    const norm = (value: string) => value.trim().replace(/\s+/g, " ");
    const target = norm(prompt);
    const sameRefs = (items: Array<{ storageKey?: string; dataUrl?: string }>) => items.length === refs.length && items.every((item, index) => {
        const current = refs[index];
        if (item.storageKey || current.storageKey) return Boolean(item.storageKey && item.storageKey === current.storageKey);
        return Boolean(item.dataUrl && item.dataUrl === current.dataUrl);
    });
    return logs.filter(log => log.status === "成功" && log.images.length > 0 && norm(log.prompt) === target && sameRefs(log.references)).sort((a, b) => b.createdAt - a.createdAt)[0] || null;
}
