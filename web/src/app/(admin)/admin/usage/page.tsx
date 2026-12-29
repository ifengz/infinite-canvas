"use client";

import { ReloadOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import { Button, DatePicker, Flex, Select, Table, Typography } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useState } from "react";

import { fetchAdminUsage, type UsageSummary } from "@/services/api/admin";
import { useUserStore } from "@/stores/use-user-store";

const amount = (value: number, count: number) => count ? `¥${value.toFixed(4)}` : "—";
const unknown = (row: UsageSummary) => row.count - row.actualCount - row.estimatedCount;

export default function AdminUsagePage() {
    const token = useUserStore((state) => state.token);
    const [range, setRange] = useState<[Dayjs, Dayjs]>(() => [dayjs().startOf("month"), dayjs()]);
    const [filters, setFilters] = useState<Record<string, string>>({});
    const [from, to] = range.map((day) => day.format("YYYY-MM-DD"));
    const query = useQuery({
        queryKey: ["admin", "usage", token, from, to],
        queryFn: () => fetchAdminUsage(token, from, to),
        enabled: Boolean(token),
        retry: false,
    });
    const data = query.data ?? [];
    const fields = ["userId", "model", "channelId", "kind"] as const;
    const names = { userId: "员工", model: "模型", channelId: "渠道", kind: "类型" };
    const rows = data.filter((row) => fields.every((key) => filters[key] == null || row[key] === filters[key]));
    const sum = (key: "count" | "actualCount" | "estimatedCount" | "actual" | "estimated") => rows.reduce((total, row) => total + row[key], 0);
    return (
        <main className="flex flex-col gap-4 p-3 tabular-nums md:px-6">
            <Flex gap={8} wrap>
                <DatePicker.RangePicker allowClear={false} value={range} onChange={(dates) => {
                    if (dates?.[0] && dates[1]) {
                        setRange([dates[0], dates[1]]);
                        setFilters({});
                    }
                }} />
                {fields.map((key) => {
                    const options = new Map(data.map((row) => [row[key], key === "userId" ? row.userDisplayName : key === "channelId" ? row.channelName : row[key]]));
                    return <Select key={key} aria-label={names[key]} placeholder={`全部${names[key]}`} style={{ width: 155 }} allowClear showSearch={{ optionFilterProp: "label" }}
                        options={Array.from(options, ([value, label]) => ({ value, label: label || value || "未记录" }))}
                        value={filters[key]} onChange={(value) => setFilters({ ...filters, [key]: value })} />;
                })}
                <Button icon={<ReloadOutlined />} onClick={() => void query.refetch()} loading={query.isFetching}>刷新</Button>
            </Flex>
            {query.error ? <Typography.Text type="danger">{query.error.message}</Typography.Text> : !query.isPending && (
                <Flex gap="8px 24px" wrap>
                    <strong>共 {sum("count")} 次</strong>
                    <span>实返折算 {amount(sum("actual"), sum("actualCount"))}</span>
                    <span>估算 {amount(sum("estimated"), sum("estimatedCount"))}</span>
                    <span>金额未知 {sum("count") - sum("actualCount") - sum("estimatedCount")} 次</span>
                </Flex>
            )}
            <Table<UsageSummary> size="small" rowKey={(row) => JSON.stringify(row)} loading={query.isFetching} dataSource={rows} scroll={{ x: 1090 }}
                pagination={{ defaultPageSize: 20, showSizeChanger: true }} columns={[
                    { title: "日期", dataIndex: "date" },
                    { title: "员工", render: (_, row) => row.userDisplayName || row.userId },
                    { title: "类型", dataIndex: "kind" },
                    { title: "模型", dataIndex: "model", width: 208, ellipsis: true },
                    { title: "渠道", render: (_, row) => row.channelName || row.channelId || "未记录" },
                    { title: "次数", dataIndex: "count", width: 72, align: "right" },
                    { title: "实返折算", align: "right", render: (_, row) => amount(row.actual, row.actualCount) },
                    { title: "估算", align: "right", render: (_, row) => amount(row.estimated, row.estimatedCount) },
                    { title: "金额未知次数", align: "right", render: (_, row) => unknown(row) },
                ]} />
            <Typography.Text type="secondary">文本仅含保留期内的服务端调用日志。金额未知含未结算或缺少计价依据的记录。</Typography.Text>
        </main>
    );
}
