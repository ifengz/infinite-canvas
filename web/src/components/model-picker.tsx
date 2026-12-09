"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Select } from "antd";
import { Cpu } from "lucide-react";

import { useAutoDLWorkflowNames } from "@/hooks/use-autodl-workflow";
import { findModelDescription } from "@/lib/model-capability-seed";
import { isWorkflowProtocol } from "@/lib/model-channel";
import { cn } from "@/lib/utils";
import type { WorkflowRef } from "@/lib/workflow-channel";
import { filterModelsByCapability, normalizeLocalChannels, useConfigStore, type AiConfig, type ModelCapability, type ModelCapabilities } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

type ModelPickerProps = {
    config: AiConfig;
    value?: string;
    channelId?: string;
    capability?: ModelCapability;
    onChange: (model: string, channelId?: string) => void;
    workflowRef?: WorkflowRef;
    onWorkflowChange?: (ref?: WorkflowRef) => void;
    className?: string;
    fullWidth?: boolean;
    placeholder?: string;
    onMissingConfig?: () => void;
};

type PickerBase = { key: string; channelId?: string; channelName: string; protocol?: string; baseUrl?: string; modelCapabilities?: ModelCapabilities };
type PickerOption = (PickerBase & { model: string }) | (PickerBase & { model: ""; workflowRef: WorkflowRef; label: string });

export function ModelPicker({ config, value, channelId, capability, onChange, workflowRef, onWorkflowChange, className, fullWidth = false, placeholder = "选择模型", onMissingConfig }: ModelPickerProps) {
    const pickerId = useId();
    const [open, setOpen] = useState(false);
    const [hovered, setHovered] = useState<{ label: string; model: string; description: string; left: number; top: number } | null>(null);
    const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const token = useUserStore((state) => state.token);
    const userReady = useUserStore((state) => state.isReady);
    const publicSettings = useConfigStore((state) => state.publicSettings);
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const recentModels = useConfigStore((state) => state.config.recentModels);
    const workflowEnabled = Boolean(onWorkflowChange && capability && capability !== "text");
    const channelOptions = useMemo<PickerOption[]>(() => {
        const channels =
            config.channelMode === "remote"
                ? config.publicChannels.map((channel) => ({ id: channel.id, protocol: channel.protocol, name: channel.name || "云端渠道", baseUrl: channel.baseUrl, models: channel.models, modelCapabilities: channel.modelCapabilities, workflows: channel.workflows || [] }))
                : normalizeLocalChannels(config).map((channel) => ({ id: channel.id, protocol: channel.protocol, name: channel.name || "本地渠道", baseUrl: channel.baseUrl, models: channel.models, modelCapabilities: channel.modelCapabilities, workflows: channel.workflowSummaries || [] }));
        const filtered = channels.filter((channel) => !isWorkflowProtocol(channel.protocol || "")).flatMap((channel) => filterModelsByCapability(channel.models ?? [], capability, channel.protocol || "", channel.modelCapabilities).map((model) => ({ key: `${channel.id}::${model}`, channelId: channel.id, channelName: channel.name, protocol: channel.protocol, baseUrl: channel.baseUrl, modelCapabilities: channel.modelCapabilities, model })));
        if (!workflowEnabled || !token) return filtered;
        const scope = config.channelMode === "remote" ? "system" : "personal";
        return [...filtered, ...channels.flatMap((channel) => isWorkflowProtocol(channel.protocol || "") ? channel.workflows.filter((entry) => entry.enabled && entry.capability === capability && entry.provider === channel.protocol).map((entry) => {
            const ref: WorkflowRef = { scope, channelId: channel.id || "", kind: entry.kind, workflowId: entry.workflowId };
            return { key: `workflow:${JSON.stringify([ref.scope, ref.channelId, ref.kind, ref.workflowId])}`, channelId: channel.id, channelName: channel.name, protocol: channel.protocol, baseUrl: channel.baseUrl, modelCapabilities: channel.modelCapabilities, model: "", workflowRef: ref, label: entry.title || entry.workflowId };
        }) : [])];
    }, [capability, config, token, workflowEnabled]);
    const modelLabel = useAutoDLWorkflowNames(channelOptions);
    const currentOption = useMemo<PickerOption | undefined>(() => {
        if (workflowRef && workflowEnabled) return channelOptions.find((item) => "workflowRef" in item && item.key === `workflow:${JSON.stringify([workflowRef.scope, workflowRef.channelId, workflowRef.kind, workflowRef.workflowId])}`);
        if (!value) return undefined;
        return channelOptions.find((item) => item.model === value && item.channelId === channelId) || channelOptions.find((item) => item.model === value);
    }, [channelId, channelOptions, value, workflowEnabled, workflowRef]);
    const options = channelOptions;

    const hideHint = useCallback(() => {
        if (hoverTimer.current) clearTimeout(hoverTimer.current);
        hoverTimer.current = setTimeout(() => setHovered(null), 80);
    }, []);

    const showHint = useCallback((element: HTMLElement, model: string, label: string) => {
        if (hoverTimer.current) clearTimeout(hoverTimer.current);
        const description = model ? findModelDescription(model, publicSettings?.modelChannel?.modelDescriptions || {}) : "自定义工作流，用途由工作流配置决定";
        hoverTimer.current = setTimeout(() => {
            const rect = element.getBoundingClientRect();
            const width = 300;
            let left = rect.right + 8;
            if (left + width > window.innerWidth - 12) left = Math.max(12, rect.left - width - 8);
            setHovered({ label, model, description, left, top: Math.min(Math.max(rect.top - 8, 12), Math.max(12, window.innerHeight - 120)) });
        }, 120);
    }, [publicSettings]);

    useEffect(() => {
        if (!open || !hovered) return;
        const clear = () => setHovered(null);
        window.addEventListener("scroll", clear, true);
        window.addEventListener("resize", clear);
        return () => {
            window.removeEventListener("scroll", clear, true);
            window.removeEventListener("resize", clear);
        };
    }, [open, hovered]);

    useEffect(() => () => { if (hoverTimer.current) clearTimeout(hoverTimer.current); }, []);

    const searchText = useMemo(() => {
        const map = new Map<string, string>();
        for (const option of options) {
            const rawModel = "workflowRef" in option ? option.label : option.model;
            const alias = "workflowRef" in option ? "" : modelLabel(option.model, option);
            const description = "workflowRef" in option ? "工作流 自定义工作流" : findModelDescription(option.model, publicSettings?.modelChannel?.modelDescriptions || {});
            map.set(option.key, [rawModel, alias === rawModel ? "" : alias, option.channelName, description].filter(Boolean).join(" "));
        }
        return map;
    }, [modelLabel, options, publicSettings]);

    const groupedOptions = useMemo(() => {
        const grouped = new Map<string, PickerOption[]>();
        for (const option of options) {
            const label = "workflowRef" in option ? "工作流" : option.channelName || "未分组";
            const list = grouped.get(label) || [];
            list.push(option);
            grouped.set(label, list);
        }
        const recent = (recentModels || []).flatMap((key) => options.filter((item) => item.key === key).slice(0, 1));
        const seen = new Set(recent.map((item) => item.key));
        const groups: Array<{ label: string; options: PickerOption[] }> = [];
        if (recent.length) groups.push({ label: "最近使用", options: recent });
        for (const [label, list] of grouped) groups.push({ label, options: list.filter((item) => !seen.has(item.key)) });
        return groups.filter((group) => group.options.length).map((group) => ({
            label: group.label,
            options: group.options.map((option) => ({
                value: option.key,
                label: <ModelLabel
                    model={"workflowRef" in option ? option.workflowRef.workflowId : option.model}
                    label={"workflowRef" in option ? `工作流 · ${option.label}` : modelLabel(option.model, option)}
                    channelName={option.channelName}
                    onHover={showHint}
                    onLeave={hideHint}
                />,
            })),
        }));
    }, [hideHint, modelLabel, options, publicSettings, recentModels, showHint]);

    const currentText = useMemo(() => {
        if (workflowRef && workflowEnabled) return currentOption && "label" in currentOption ? currentOption.label : "工作流已停用、未公开或删除，请重新选择";
        if (!currentOption) return "";
        return modelLabel(currentOption.model === "" ? "" : currentOption.model, currentOption) || currentOption.model || value || "";
    }, [currentOption, modelLabel, value, workflowEnabled, workflowRef]);

    useEffect(() => {
        if (workflowRef && workflowEnabled) {
            const workflowOptionsReady = workflowRef.scope === "system"
                ? publicSettings !== null
                : config.workflowSyncTouched === true;
            if (token && userReady && workflowOptionsReady && !currentOption && channelOptions.some((item) => !("workflowRef" in item))) {
                onWorkflowChange?.(undefined);
            }
            return;
        }
        if (value && currentOption?.channelId && !("workflowRef" in currentOption) && channelId !== currentOption.channelId) onChange(value, currentOption.channelId);
    }, [channelId, channelOptions, config.workflowSyncTouched, currentOption, onChange, onWorkflowChange, publicSettings, token, userReady, value, workflowEnabled, workflowRef]);

    useEffect(() => {
        const closeOtherPicker = (event: Event) => {
            if ((event as CustomEvent<string>).detail !== pickerId) setOpen(false);
        };
        window.addEventListener("model-picker-open", closeOtherPicker);
        return () => window.removeEventListener("model-picker-open", closeOtherPicker);
    }, [pickerId]);

    return (
        <>
        <Select
            showSearch
            value={currentOption ? currentOption.key : undefined}
            placeholder={currentText || placeholder}
            open={open}
            onOpenChange={(nextOpen) => {
                if (nextOpen && !options.length && config.channelMode === "local") {
                    onMissingConfig?.();
                    return;
                }
                if (nextOpen) window.dispatchEvent(new CustomEvent("model-picker-open", { detail: pickerId }));
                setOpen(nextOpen);
            }}
            filterOption={(input, option) => (searchText.get(String(option?.value)) || "").toLowerCase().includes(input.trim().toLowerCase())}
            onSelect={(nextValue) => {
                const option = options.find((item) => item.key === nextValue);
                if (!option) return;
                if ("workflowRef" in option) onWorkflowChange?.(option.workflowRef);
                else {
                    const recent = [option.key, ...(recentModels || []).filter((key) => key !== option.key)].slice(0, 8);
                    updateConfig("recentModels", recent);
                    onChange(option.model, option.channelId);
                    if (workflowRef) onWorkflowChange?.(undefined);
                }
            }}
            options={groupedOptions}
            className={cn("canvas-composer-model-picker h-8 !rounded-full !bg-transparent !px-3 text-sm font-normal", fullWidth ? "w-full min-w-0" : "min-w-[9rem]", className)}
            popupMatchSelectWidth={false}
            listHeight={360}
            styles={{ popup: { root: { zIndex: 1300 } } }}
            notFoundContent={config.channelMode === "remote" ? "暂无可用模型" : "请先到配置里拉取模型列表"}
            title={currentText}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        />
        {open && hovered ? createPortal(
            <div
                data-canvas-no-zoom
                className="pointer-events-none fixed z-[1400] w-[300px] rounded-xl border border-border/70 bg-popover p-3 text-popover-foreground shadow-xl"
                style={{ left: hovered.left, top: hovered.top }}
            >
                <div className="text-sm font-medium">{hovered.label}</div>
                {hovered.model && hovered.model !== hovered.label ? <div className="mt-0.5 truncate text-xs opacity-55">{hovered.model}</div> : null}
                <div className="mt-2 text-xs leading-relaxed">{hovered.description || "暂无说明"}</div>
            </div>,
            document.body,
        ) : null}
        </>
    );
}

function ModelLabel({ model, label, channelName, onHover, onLeave }: { model: string; label?: string; channelName?: string; onHover?: (element: HTMLElement, model: string, label: string) => void; onLeave?: () => void }) {
    return (
        <span
            className="flex min-w-0 items-center gap-2"
            onPointerEnter={(event) => onHover?.(event.currentTarget, model, label || model)}
            onPointerLeave={onLeave}
            onFocus={(event) => onHover?.(event.currentTarget, model, label || model)}
            onBlur={onLeave}
        >
            <ModelIcon model={model} />
            <span className="truncate">{label || model}</span>
            {channelName ? <span className="ml-auto max-w-24 shrink-0 truncate text-xs opacity-50">{channelName}</span> : null}
        </span>
    );
}

function ModelIcon({ model }: { model: string }) {
    const icon = resolveModelIcon(model);
    return icon ? <img src={icon} alt="" className={`size-4 shrink-0 ${icon === "/icons/openai.svg" || icon === "/icons/grok.svg" || icon === "/icons/xiaomi.svg" ? "dark:invert" : ""}`} /> : <Cpu className="size-4 shrink-0 opacity-70" />;
}

function resolveModelIcon(model: string) {
    const name = model.toLowerCase();
    if (name.includes("claude") || name.includes("anthropic")) return "/icons/claude.svg";
    if (name.includes("gemini") || name.includes("google")) return "/icons/gemini.svg";
    if (name.includes("gpt") || name.includes("openai")) return "/icons/openai.svg";
    if (name.includes("grok") || name.includes("grok")) return "/icons/grok.svg";
    if (name.includes("deepseek") || name.includes("deepseek")) return "/icons/deepseek.svg";
    if (name.includes("glm") || name.includes("glm")) return "/icons/glm.svg";
    if (name.includes("qwen") || name.includes("wan") || name.includes("happyhorse") || name.includes("alibaba")) return "/icons/alibaba.svg";
    if (name.includes("doubao") || name.includes("seedance") || name.includes("seedream") || name.includes("bytedance") || name.includes("sd2-5") || name.includes("sd2.5")) return "/icons/doubao.svg";
    if (name.includes("kling")) return "/icons/kling.svg";
    if (name.includes("minimax") || name.includes("hailuo") || name.startsWith("speech-")) return "/icons/minimax.svg";
    if (name.includes("magi-") || name === "magi" || name.includes("sand")) return "/icons/sand.svg";
    if (name.includes("mimo") || name.includes("xiaomi")) return "/icons/xiaomi.svg";
    return "";
}
