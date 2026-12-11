"use client";

import { CloudDownloadOutlined, DeleteOutlined, FormatPainterOutlined, PlusOutlined, ReloadOutlined, SaveOutlined } from "@ant-design/icons";
import { Button, Card, Flex, Input, InputNumber, Select, Space, Table, Tag, Typography, message } from "antd";
import { useEffect, useMemo, useState } from "react";

import { ModelPriceComparisonChart } from "@/components/model-price-comparison-chart";
import { MODEL_DESCRIPTION_SEED } from "@/lib/model-capability-seed";
import type { AdminModelPrice, AdminSettings } from "@/services/api/admin";
import { fetchAdminSettings, saveAdminSettings } from "@/services/api/admin";
import { apiPost } from "@/services/api/request";
import { useUserStore } from "@/stores/use-user-store";

const resolutionOptions = ["1K", "2K", "4K", "720p", "1080p"].map((value) => ({ label: value, value }));
const qualityOptions = ["auto", "low", "medium", "high", "xhigh", "max"].map((value) => ({ label: value, value }));

type Row = AdminModelPrice & { rowKey: string };

export default function AdminModelPricesPage() {
    const token = useUserStore((state) => state.token);
    const [settings, setSettings] = useState<AdminSettings | null>(null);
    const [rows, setRows] = useState<Row[]>([]);
    const [descriptions, setDescriptions] = useState<Record<string, string>>({});
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [syncing, setSyncing] = useState(false);

    const modelOptions = useMemo(() => {
        const values = new Set<string>();
        for (const item of settings?.public.modelChannel.availableModels || []) values.add(item);
        for (const item of settings?.public.modelChannel.modelCosts || []) values.add(item.model);
        for (const item of rows) values.add(item.model);
        return Array.from(values)
            .filter(Boolean)
            .sort()
            .map((value) => ({ label: value, value }));
    }, [rows, settings]);

    const load = async () => {
        if (!token) return;
        setLoading(true);
        try {
            const data = await fetchAdminSettings(token);
            setSettings(data);
            setRows((data.public.modelChannel.modelPrices || []).map((item, index) => ({ ...item, rowKey: `${index}-${item.model}` })));
            setDescriptions({ ...(data.public.modelChannel.modelDescriptions || {}) });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "加载配置失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void load();
    }, [token]);

    const updateRow = (rowKey: string, patch: Partial<Row>) => setRows((current) => current.map((item) => (item.rowKey === rowKey ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item)));

    const addRow = () => setRows((current) => [...current, { rowKey: `new-${Date.now()}`, model: "", provider: "", resolution: "", quality: "", unitPrice: 0, updatedAt: new Date().toISOString() }]);

    const removeRow = (rowKey: string) => setRows((current) => current.filter((item) => item.rowKey !== rowKey));

    const syncNow = async () => {
        if (!token) return;
        setSyncing(true);
        try {
            await apiPost("/api/admin/settings/model-prices/sync", {}, token);
            await load();
            message.success("已从上游拉取价格");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "拉取失败");
        } finally {
            setSyncing(false);
        }
    };

    const save = async () => {
        if (!token || !settings) return;
        const invalid = rows.find((item) => !item.model.trim() || item.unitPrice < 0);
        if (invalid) {
            message.error("模型名不能为空，单价不能为负数");
            return;
        }
        setSaving(true);
        try {
            const next: AdminSettings = {
                ...settings,
                public: {
                    ...settings.public,
                    modelChannel: {
                        ...settings.public.modelChannel,
                        modelDescriptions: Object.fromEntries(
                            Object.entries(descriptions)
                                .filter(([model, text]) => model.trim() && text.trim())
                                .map(([model, text]) => [model.trim(), text.trim()]),
                        ),
                        // 在原自动行上改动即视为人工定价，否则下次定时拉取会覆盖。
                        modelPrices: rows.map(({ rowKey: _rowKey, ...item }) => {
                            const original = settings.public.modelChannel.modelPrices.find(
                                (source) => source.model === item.model && (source.provider || "") === (item.provider || "") && (source.resolution || "") === (item.resolution || "") && (source.quality || "") === (item.quality || ""),
                            );
                            const edited = original && original.unitPrice !== item.unitPrice;
                            return {
                                ...item,
                                model: item.model.trim(),
                                provider: (item.provider || "").trim(),
                                resolution: (item.resolution || "").trim(),
                                quality: (item.quality || "").trim(),
                                source: edited ? "manual" : item.source,
                                updatedAt: new Date().toISOString(),
                            };
                        }),
                    },
                },
            };
            const result = await saveAdminSettings(token, next);
            setSettings(result);
            setRows((result.public.modelChannel.modelPrices || []).map((item, index) => ({ ...item, rowKey: `${index}-${item.model}` })));
            setDescriptions({ ...(result.public.modelChannel.modelDescriptions || {}) });
            message.success("已保存模型成本价");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败");
        } finally {
            setSaving(false);
        }
    };

    const prefillDescriptions = () => {
        const next = { ...descriptions };
        let filled = 0;
        for (const model of modelOptions.map((item) => item.value)) {
            if (next[model]?.trim()) continue;
            const seed = MODEL_DESCRIPTION_SEED[model]?.trim();
            if (!seed) continue;
            next[model] = seed;
            filled += 1;
        }
        if (!filled) return message.info("没有可预填的说明，已填写的不会被覆盖");
        setDescriptions(next);
        message.success(`已预填 ${filled} 条说明，保存后生效；已填写的不会被覆盖`);
    };

    return (
        <div className="flex flex-col gap-4 p-6">
            <Card
                title={
                    <Typography.Title level={5} style={{ margin: 0 }}>
                        供应商成本对比
                    </Typography.Title>
                }
                extra={<Typography.Text type="secondary">点「立即拉取上游价格」后自动更新</Typography.Text>}
            >
                <Flex vertical gap={12}>
                    <Typography.Text type="secondary">按模型对比各上游渠道的单价（元 / 张），只显示被两个以上供应商同时覆盖的模型，方便判断该把流量放在哪家。数据直接来自下方成本价表，手动改价保存后也会同步。</Typography.Text>
                    <ModelPriceComparisonChart rows={rows} loading={loading} />
                </Flex>
            </Card>
            <Card
                title={
                    <Typography.Title level={5} style={{ margin: 0 }}>
                        模型成本价（元 / 张）
                    </Typography.Title>
                }
                extra={
                    <Space>
                        <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
                            刷新
                        </Button>
                        <Button icon={<FormatPainterOutlined />} onClick={prefillDescriptions}>
                            AI 预填说明
                        </Button>
                        <Button icon={<CloudDownloadOutlined />} onClick={() => void syncNow()} loading={syncing}>
                            立即拉取上游价格
                        </Button>
                        <Button type="primary" icon={<SaveOutlined />} onClick={() => void save()} loading={saving}>
                            保存
                        </Button>
                    </Space>
                }
            >
                <Flex vertical gap={12}>
                    <Typography.Text type="secondary">
                        这里维护的是我们付给上游的成本估算，用于生成记录里自动计算每张图片的费用和合计；和「系统设置 → 模型／工作流算力点」是两套独立价格。生成时按「模型 + 分辨率 +
                        质量档」精确匹配，未匹配到则不显示费用。「用途说明」按模型名全局生效，同一模型在不同渠道共用，新渠道加进来后会自动匹配。
                    </Typography.Text>
                    <Typography.Text type="secondary">来源为「自动」的行每天 09:00 从 grsai / RelayCore 拉取并覆盖；手动添加或修改的行不会被覆盖。TokenFree 价格改为后台手动维护。系统设置 → 模型成本价自动同步可关闭或改时间。</Typography.Text>
                    <Table<Row>
                        rowKey="rowKey"
                        size="small"
                        loading={loading}
                        pagination={false}
                        dataSource={rows}
                        columns={[
                            {
                                title: "模型",
                                dataIndex: "model",
                                width: 260,
                                render: (_, item) => <Select showSearch className="!w-full" placeholder="选择模型" value={item.model || undefined} options={modelOptions} onChange={(model) => updateRow(item.rowKey, { model })} />,
                            },
                            {
                                title: "用途说明",
                                dataIndex: "description",
                                width: 260,
                                render: (_, item) => (
                                    <Input className="!w-full" placeholder="一句话说明适合干嘛" value={descriptions[item.model] || ""} onChange={(event) => setDescriptions((current) => ({ ...current, [item.model]: event.target.value }))} />
                                ),
                            },
                            {
                                title: "供应商",
                                dataIndex: "provider",
                                width: 140,
                                render: (_, item) => <Input className="!w-full" placeholder="如 grsai" value={item.provider || ""} onChange={(event) => updateRow(item.rowKey, { provider: event.target.value })} />,
                            },
                            {
                                title: "分辨率",
                                dataIndex: "resolution",
                                width: 120,
                                render: (_, item) => (
                                    <Select allowClear className="!w-full" placeholder="全部" value={item.resolution || undefined} options={resolutionOptions} onChange={(resolution) => updateRow(item.rowKey, { resolution: resolution || "" })} />
                                ),
                            },
                            {
                                title: "质量档",
                                dataIndex: "quality",
                                width: 120,
                                render: (_, item) => <Select allowClear className="!w-full" placeholder="全部" value={item.quality || undefined} options={qualityOptions} onChange={(quality) => updateRow(item.rowKey, { quality: quality || "" })} />,
                            },
                            {
                                title: "单价（元/张）",
                                dataIndex: "unitPrice",
                                width: 150,
                                render: (_, item) => <InputNumber min={0} step={0.001} precision={4} className="!w-full" value={item.unitPrice} onChange={(value) => updateRow(item.rowKey, { unitPrice: Number(value) || 0 })} />,
                            },
                            {
                                title: "来源",
                                dataIndex: "source",
                                width: 90,
                                render: (_, item) => <Tag color={item.source === "auto" ? "blue" : "default"}>{item.source === "auto" ? "自动" : "手动"}</Tag>,
                            },
                            {
                                title: "更新时间",
                                dataIndex: "updatedAt",
                                width: 180,
                                render: (_, item) => <Tag>{item.updatedAt === "seed" ? "预置" : item.updatedAt ? new Date(item.updatedAt).toLocaleString("zh-CN") : "—"}</Tag>,
                            },
                            {
                                title: "操作",
                                key: "action",
                                width: 70,
                                render: (_, item) => <Button danger type="text" icon={<DeleteOutlined />} onClick={() => removeRow(item.rowKey)} />,
                            },
                        ]}
                    />
                    <Button type="dashed" block icon={<PlusOutlined />} onClick={addRow}>
                        添加价格
                    </Button>
                </Flex>
            </Card>
        </div>
    );
}
