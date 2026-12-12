import { useQuery } from "@tanstack/react-query";
import type { Dayjs } from "dayjs";
import { useState } from "react";

import type { AdminImageTask, AdminVideoTask, fetchAdminImageTasks } from "@/services/api/admin";
import { useUserStore } from "@/stores/use-user-store";

type Task = AdminImageTask | AdminVideoTask;

export async function taskCsv<Item>(pages: AsyncIterable<Item[]>, header: string[], row: (item: Item) => unknown[], cell: (value: unknown) => string) {
    const line = (values: unknown[]) => values.map(cell).join(",");
    const parts = [new Blob(["\uFEFF", line(header)])];
    for await (const batch of pages) {
        parts.push(new Blob(["\r\n", batch.map((item) => line(row(item))).join("\r\n")]));
    }
    return new Blob(parts, { type: "text/csv;charset=utf-8" });
}

export function useAdminTasks<Item extends Task>(kind: "image" | "video", load: (...args: Parameters<typeof fetchAdminImageTasks>) => Promise<{ items: Item[]; total: number }>) {
    const token = useUserStore((state) => state.token);
    const [keyword, setKeyword] = useState("");
    const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [filter, setFilter] = useState({ keyword: "", from: "", to: "" });
    const query = useQuery({
        queryKey: ["admin", kind, token, filter, page, pageSize],
        queryFn: () => load(token, { ...filter, page, pageSize }),
        enabled: Boolean(token),
        retry: false,
    });
    const apply = (text: string, dates: typeof range) => {
        setPage(1);
        setKeyword(text);
        setRange(dates);
        const next = { keyword: text.trim(), from: dates?.[0].format("YYYY-MM-DD") || "", to: dates?.[1].format("YYYY-MM-DD") || "" };
        if (page === 1 && next.keyword === filter.keyword && next.from === filter.from && next.to === filter.to) void query.refetch();
        setFilter(next);
    };
    return { token, keyword, setKeyword, range, apply, filter, page, setPage, pageSize, setPageSize, tasks: query.data?.items ?? [], total: query.data?.total ?? 0, loading: query.isFetching, error: query.error };
}

export function costAmount(item: Task) {
    if (item.costSource === "actual" && !item.upstreamPoints && !item.amountCny) return 0;
    return (item.status === "completed" || item.costSource === "actual") && item.amountCny > 0 ? item.amountCny : "";
}

export function formatAmount(item: Task) {
    if (item.workflowRef) return "工作流计费";
    const amount = costAmount(item);
    if (amount === "") return "未知";
    return `${item.costSource === "actual" ? "" : "约 "}¥${amount.toFixed(4)}`;
}
