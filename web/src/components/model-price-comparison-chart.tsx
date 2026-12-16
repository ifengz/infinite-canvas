"use client";

import { Chart } from "chart.js/auto";
import { Empty, Segmented, Select } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";

import { buildComparison, isCanvasColor, providerColor, PROVIDER_BASIS, PROVIDER_FALLBACK, PROVIDER_LABELS, type Row } from "@/lib/model-price-comparison";

// 刻度文字、网格线同样走 canvas 渲染，解析失败时退回这些浅色值（现代浏览器下
// oklch 变量已被 readColor 规范成 rgba()，正常不会落到这里）。
const SEMANTIC_FALLBACK: Record<string, string> = {
    "--muted-foreground": "#8b8b8b",
    "--border": "#e5e5e5",
};

function readColor(name: string) {
    if (typeof window === "undefined") return "";
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    probe.style.display = "none";
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    // Chart.js 的 @kurkle/color 解析不了 oklch()/lab()（条形会变黑）；借 canvas 让
    // 浏览器自己的 CSS 解析器把颜色规范成 rgba()，主题变量才能随明暗正确生效。
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx) {
        ctx.fillStyle = "rgb(1, 2, 3)";
        ctx.fillStyle = value;
        if (ctx.fillStyle !== "#010203") return ctx.fillStyle;
    }
    return value;
}

function resolveColor(name: string) {
    const value = readColor(name);
    if (isCanvasColor(value)) return value;
    return PROVIDER_FALLBACK[name] ?? PROVIDER_FALLBACK["--provider-other"];
}

function resolveSemantic(name: string) {
    const value = readColor(name);
    if (isCanvasColor(value)) return value;
    return SEMANTIC_FALLBACK[name] ?? SEMANTIC_FALLBACK["--muted-foreground"];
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

    const chartProviders = useMemo(() => providers.filter((provider) => visible.some(([, bucket]) => bucket.has(provider))), [providers, visible]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        chartRef.current?.destroy();
        chartRef.current = null;
        if (!visible.length) return;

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
    }, [visible, chartProviders]);

    if (!comparable.length) {
        return <Empty className="!my-8" description={loading ? "加载中…" : "还没有两个以上供应商都提供的模型，补充供应商后再点「立即拉取上游价格」即可看到对比"} />;
    }

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    {chartProviders.map((provider) => (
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
                共 {comparable.length} 个模型被两个以上供应商同时覆盖，当前显示 {visible.length} 个。统一为人民币元/张；数据取自本页成本价表，拉取上游价格后自动刷新。均为估算价，不是对账数字。
            </p>
            <p className="m-0 text-xs text-muted-foreground">
                口径：{chartProviders.map((provider) => `${PROVIDER_LABELS[provider] ?? provider} = ${PROVIDER_BASIS[provider] ?? "人工维护价"}`).join("；")}。
            </p>
        </div>
    );
}
