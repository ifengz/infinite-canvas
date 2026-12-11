"use client";

import { Chart } from "chart.js/auto";
import { Empty, Segmented, Select } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";

import type { AdminModelPrice } from "@/services/api/admin";

type Row = AdminModelPrice & { rowKey: string };

// 各供应商配色，与 globals.css 里的 --provider-* 变量对应。
// 十六进制是 Chart.js 的兜底值：canvas 解析不了 oklch()/lab() 这类现代色彩语法。
const PROVIDER_COLORS: Record<string, string> = {
    grsai: "--provider-grsai",
    relaycore: "--provider-relaycore",
    tokenfree: "--provider-tokenfree",
    gemiaude: "--provider-gemiaude",
};

const PROVIDER_FALLBACK: Record<string, string> = {
    "--provider-grsai": "#008a39",
    "--provider-relaycore": "#2389e2",
    "--provider-tokenfree": "#a17adf",
    "--provider-gemiaude": "#e96e50",
    "--provider-other": "#79818d",
};

const PROVIDER_LABELS: Record<string, string> = {
    grsai: "grsai",
    relaycore: "relaycore",
    tokenfree: "tokenfree",
    gemiaude: "gemiaude",
};

// canvas 的 fillStyle 只认 rgb()/rgba()/#hex，解析不了 oklch()/lab()/color()。
function isCanvasColor(value: string) {
    const text = value.trim().toLowerCase();
    if (!text) return false;
    return /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(text) || text.startsWith("rgb(") || text.startsWith("rgba(");
}

function readColor(name: string) {
    if (typeof window === "undefined") return "";
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    probe.style.display = "none";
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
}

// 拿到能直接喂给 canvas 的颜色；解析不了就退回十六进制常量。
function resolveColor(name: string) {
    const value = readColor(name);
    if (isCanvasColor(value)) return value;
    return PROVIDER_FALLBACK[name] ?? PROVIDER_FALLBACK["--provider-other"];
}

// 刻度文字、网格线同样走 canvas 渲染，oklch()/lab() 也要换算成可解析格式。
const SEMANTIC_FALLBACK: Record<string, string> = {
    "--muted-foreground": "#8b8b8b",
    "--border": "#e5e5e5",
    "--foreground": "#1c1c1c",
};

function resolveSemantic(name: string) {
    const value = readColor(name);
    if (isCanvasColor(value)) return value;
    return SEMANTIC_FALLBACK[name] ?? SEMANTIC_FALLBACK["--muted-foreground"];
}

function providerColor(provider: string) {
    const key = (provider || "").trim().toLowerCase();
    if (PROVIDER_COLORS[key]) return PROVIDER_COLORS[key];
    // 未登记的供应商按名称稳定取一个色位，避免每次刷新颜色乱跳。
    const known = Object.keys(PROVIDER_COLORS);
    const hash = Array.from(key).reduce((acc, char) => acc + char.charCodeAt(0), 0);
    return known[hash % known.length] ?? "--provider-other";
}

/** 把价格行按「模型」聚合，同一模型在不同供应商下的价格放在一条上对比。 */
function buildComparison(rows: Row[]) {
    const byModel = new Map<string, Map<string, number>>();
    for (const row of rows) {
        const model = (row.model || "").trim();
        if (!model) continue;
        const provider = (row.provider || "").trim();
        if (!provider) continue;
        const price = Number(row.unitPrice);
        if (!Number.isFinite(price) || price <= 0) continue;
        const bucket = byModel.get(model) ?? new Map<string, number>();
        // 同一供应商同一模型有分辨率/质量细分时取最低价，代表「最便宜能做到的规格」。
        const current = bucket.get(provider);
        if (current === undefined || price < current) bucket.set(provider, price);
        byModel.set(model, bucket);
    }

    const providers = new Set<string>();
    for (const bucket of byModel.values()) for (const provider of bucket.keys()) providers.add(provider);

    // 只保留两个及以上供应商都有的模型，这些才是真正有对比价值的行。
    const comparable = Array.from(byModel.entries()).filter(([, bucket]) => bucket.size >= 2);
    comparable.sort((a, b) => {
        const minA = Math.min(...a[1].values());
        const minB = Math.min(...b[1].values());
        return minA - minB;
    });

    return { comparable, providers: Array.from(providers).sort() };
}

export function ModelPriceComparisonChart({ rows, loading }: { rows: Row[]; loading?: boolean }) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const chartRef = useRef<Chart | null>(null);
    const [modelLimit, setModelLimit] = useState<number>(12);
    const [providerFilter, setProviderFilter] = useState<string>("all");

    const { comparable, providers } = useMemo(() => buildComparison(rows), [rows]);

    const visible = useMemo(() => {
        const filtered = providerFilter === "all" ? comparable : comparable.filter(([, bucket]) => bucket.has(providerFilter));
        return filtered.slice(0, modelLimit);
    }, [comparable, modelLimit, providerFilter]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        chartRef.current?.destroy();
        chartRef.current = null;
        if (!visible.length) return;

        const chartProviders = providers.filter((provider) => visible.some(([, bucket]) => bucket.has(provider)));
        const chart = new Chart(canvas, {
            type: "bar",
            data: {
                labels: visible.map(([model]) => model),
                datasets: chartProviders.map((provider) => ({
                    label: PROVIDER_LABELS[provider] ?? provider,
                    data: visible.map(([, bucket]) => bucket.get(provider) ?? null),
                    backgroundColor: resolveColor(providerColor(provider)),
                    borderColor: resolveColor(providerColor(provider)),
                    borderWidth: 1,
                    borderRadius: 3,
                })),
            },
            options: {
                indexAxis: "y",
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: (ctx) => `${ctx.dataset.label}：¥${Number(ctx.parsed.x ?? 0).toFixed(4)}`,
                        },
                    },
                },
                scales: {
                    x: {
                        beginAtZero: true,
                        title: { display: true, text: "元 / 张", color: resolveSemantic("--muted-foreground") },
                        ticks: { callback: (value) => `¥${Number(value).toFixed(3)}`, color: resolveSemantic("--muted-foreground") },
                        grid: { color: resolveSemantic("--border") },
                    },
                    y: {
                        ticks: { autoSkip: false, color: resolveSemantic("--muted-foreground") },
                        grid: { color: resolveSemantic("--border") },
                    },
                },
            },
        });
        chartRef.current = chart;

        const observer = new MutationObserver(() => {
            chart.data.datasets.forEach((dataset, index) => {
                const provider = chartProviders[index];
                if (!provider) return;
                const color = resolveColor(providerColor(provider));
                dataset.backgroundColor = color;
                dataset.borderColor = color;
            });
            const foreground = resolveSemantic("--muted-foreground");
            const border = resolveSemantic("--border");
            Object.values(chart.options.scales ?? {}).forEach((scale) => {
                if (!scale) return;
                if (scale.ticks) scale.ticks.color = foreground;
                if (scale.grid) scale.grid.color = border;
                if (scale.title) scale.title.color = foreground;
            });
            chart.update("none");
        });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
        return () => {
            observer.disconnect();
            chart.destroy();
            chartRef.current = null;
        };
    }, [visible, providers]);

    if (!comparable.length) {
        return <Empty className="!my-8" description={loading ? "加载中…" : "还没有两个以上供应商都提供的模型，补充供应商后再点「立即拉取上游价格」即可看到对比"} />;
    }

    const activeProviders = providers.filter((provider) => visible.some(([, bucket]) => bucket.has(provider)));

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    {activeProviders.map((provider) => (
                        <span key={provider} className="flex items-center gap-1.5">
                            <span className="size-2.5 rounded-[2px]" style={{ background: `var(${providerColor(provider)})` }} />
                            {PROVIDER_LABELS[provider] ?? provider}
                        </span>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {providers.length > 1 && (
                        <Select
                            size="small"
                            className="w-36"
                            value={providerFilter}
                            onChange={setProviderFilter}
                            options={[{ label: "全部供应商", value: "all" }, ...providers.map((provider) => ({ label: PROVIDER_LABELS[provider] ?? provider, value: provider }))]}
                        />
                    )}
                    <Segmented
                        size="small"
                        value={modelLimit}
                        onChange={(value) => setModelLimit(Number(value))}
                        options={[
                            { label: "前 10", value: 10 },
                            { label: "前 20", value: 20 },
                            { label: "全部", value: Math.max(comparable.length, 10) },
                        ]}
                    />
                </div>
            </div>
            <div style={{ position: "relative", width: "100%", height: `${Math.max(visible.length, 4) * 34 + 90}px` }}>
                <canvas ref={canvasRef} role="img" aria-label="各供应商生图模型单价对比条形图">
                    {visible
                        .map(
                            ([model, bucket]) =>
                                `${model}：${Array.from(bucket.entries())
                                    .map(([provider, price]) => `${provider} ¥${price}`)
                                    .join("，")}`,
                        )
                        .join("；")}
                </canvas>
            </div>
            <p className="m-0 text-xs text-muted-foreground">
                共 {comparable.length} 个模型被两个以上供应商同时覆盖，当前显示 {visible.length} 个。数据取自本页成本价表，拉取上游价格后自动刷新。
            </p>
        </div>
    );
}
