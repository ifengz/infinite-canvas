"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Cpu } from "lucide-react";

import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger } from "@/components/ui/select";
import { useAutoDLWorkflowNames } from "@/hooks/use-autodl-workflow";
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
    const [hoveredKey, setHoveredKey] = useState("");
    const [hintPosition, setHintPosition] = useState<{ left: number; top: number } | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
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
    const groups = useMemo(() => {
        const grouped = new Map<string, PickerOption[]>();
        for (const option of options) {
            const label = "workflowRef" in option ? "工作流" : option.channelName || "未分组";
            const list = grouped.get(label) || [];
            list.push(option);
            grouped.set(label, list);
        }
        const recent = (recentModels || []).flatMap((key) => options.filter((item) => item.key === key).slice(0, 1));
        const seen = new Set(recent.map((item) => item.key));
        const result: Array<{ label: string; options: PickerOption[] }> = [];
        if (recent.length) result.push({ label: "最近使用", options: recent });
        for (const [label, list] of grouped) result.push({ label, options: list.filter((item) => !seen.has(item.key)) });
        return result;
    }, [recentModels, options]);
    const current = workflowRef && workflowEnabled ? (currentOption && "label" in currentOption ? currentOption.label : "") : value || "";
    const currentValue = current && currentOption ? currentOption.key : "";
    const hoveredOption = useMemo(() => options.find((item) => item.key === hoveredKey), [hoveredKey, options]);
    const hint = useMemo(() => {
        if (!hoveredOption) return null;
        if ("workflowRef" in hoveredOption) return { title: `工作流 · ${hoveredOption.label}`, alias: "", description: "自定义工作流，用途由工作流配置决定", tags: ["工作流"] };
        const model = hoveredOption.model;
        const alias = modelLabel(model, hoveredOption);
        const price = publicSettings?.modelChannel?.modelPrices?.find((item) => item.model === model);
        const effectiveCapability = hoveredOption.modelCapabilities?.[model] || capability;
        const capabilityLabel = { image: "生图", video: "视频", text: "文本", audio: "音频" }[effectiveCapability as ModelCapability] || "";
        return {
            title: alias !== model ? alias : model,
            alias: alias !== model ? model : "",
            description: publicSettings?.modelChannel?.modelDescriptions?.[model]?.trim() || "未标注用途",
            tags: [capabilityLabel, price?.resolution, price?.quality].filter(Boolean) as string[],
        };
    }, [capability, hoveredOption, modelLabel, publicSettings]);

    useEffect(() => {
        if (!open || !hoveredKey) {
            setHintPosition(null);
            return;
        }
        const update = () => {
            const rect = triggerRef.current?.getBoundingClientRect();
            if (!rect) return;
            const width = 288;
            let left = rect.right + 8;
            if (left + width > window.innerWidth - 12) left = Math.max(12, rect.left - width - 8);
            setHintPosition({ left, top: Math.min(Math.max(rect.top, 12), Math.max(12, window.innerHeight - 140)) });
        };
        update();
        window.addEventListener("scroll", update, true);
        window.addEventListener("resize", update);
        return () => {
            window.removeEventListener("scroll", update, true);
            window.removeEventListener("resize", update);
        };
    }, [hoveredKey, open]);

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
            if ((event as CustomEvent<string>).detail !== pickerId) {
                setOpen(false);
                setHoveredKey("");
                setHintPosition(null);
            }
        };
        window.addEventListener("model-picker-open", closeOtherPicker);
        return () => window.removeEventListener("model-picker-open", closeOtherPicker);
    }, [pickerId]);

    return (
        <>
        <Select
            open={open}
            value={current ? currentValue : ""}
            onOpenChange={(nextOpen) => {
                if (nextOpen && !options.length && config.channelMode === "local") {
                    onMissingConfig?.();
                    return;
                }
                if (nextOpen) window.dispatchEvent(new CustomEvent("model-picker-open", { detail: pickerId }));
                else {
                    setHoveredKey("");
                    setHintPosition(null);
                }
                setOpen(nextOpen);
            }}
            onValueChange={(nextValue) => {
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
        >
            <SelectTrigger
                ref={triggerRef}
                className={cn(
                    "canvas-composer-model-picker h-8 w-fit max-w-full gap-2 rounded-full border border-input bg-transparent px-3 text-sm font-normal shadow-sm transition-colors",
                    fullWidth ? "w-full min-w-0 justify-start" : "min-w-[9rem] justify-start",
                    "data-[state=open]:border-ring data-[state=open]:ring-2 data-[state=open]:ring-ring/20",
                    className,
                )}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                title={workflowRef && workflowEnabled && !currentOption ? "工作流已停用、未公开或删除，请重新选择" : current || placeholder}
            >
                <ModelIcon model={current} />
                <span className="canvas-model-picker-text min-w-0 flex-1 truncate text-left">{workflowRef && workflowEnabled ? current || "工作流已停用、未公开或删除，请重新选择" : modelLabel(current, currentOption) || placeholder}</span>
            </SelectTrigger>
            <SelectContent
                data-canvas-no-zoom
                className="z-[1200] w-80 max-w-[calc(100vw-24px)] rounded-xl border border-border/70 bg-popover p-1 shadow-xl"
                position="popper"
                align="start"
                side="bottom"
                sideOffset={6}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
            >
                {options.length ? (
                    groups.filter((group) => group.options.length).map((group) => (
                        <SelectGroup key={group.label}>
                            <SelectLabel>{group.label}</SelectLabel>
                            {group.options.map((option) => {
                                const description = "workflowRef" in option ? "自定义工作流" : (publicSettings?.modelChannel?.modelDescriptions?.[option.model]?.trim() || "");
                                return (
                                    <SelectItem
                                        key={option.key}
                                        value={option.key}
                                        textValue={`${"workflowRef" in option ? option.label : modelLabel(option.model, option)} ${option.model} ${option.channelName} ${description}`}
                                        onPointerEnter={() => setHoveredKey(option.key)}
                                        onFocus={() => setHoveredKey(option.key)}
                                    >
                                        <ModelLabel model={"workflowRef" in option ? option.workflowRef.workflowId : option.model} label={"workflowRef" in option ? `工作流 · ${option.label}` : modelLabel(option.model, option)} channelName={option.channelName} description={description} />
                                    </SelectItem>
                                );
                            })}
                        </SelectGroup>
                    ))
                ) : (
                    <SelectItem value="__empty__" disabled>
                        {config.channelMode === "remote" ? "暂无可用模型" : "请先到配置里拉取模型列表"}
                    </SelectItem>
                )}
            </SelectContent>
        </Select>
        {open && hint && hintPosition ? createPortal(
            <div
                data-canvas-no-zoom
                className="pointer-events-none fixed z-[1300] w-72 rounded-xl border border-border/70 bg-popover p-3 text-popover-foreground shadow-xl"
                style={{ left: hintPosition.left, top: hintPosition.top }}
            >
                <div className="text-sm font-medium">{hint.title}</div>
                {hint.alias ? <div className="mt-0.5 text-xs opacity-60">别名：{hint.alias}</div> : null}
                <div className="mt-2 text-xs leading-relaxed">{hint.description}</div>
                {hint.tags.length ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                        {hint.tags.map((tag) => <span key={tag} className="rounded-md bg-secondary px-1.5 py-0.5 text-[11px] opacity-80">{tag}</span>)}
                    </div>
                ) : null}
            </div>,
            document.body,
        ) : null}
        </>
    );
}

function ModelLabel({ model, label, channelName, description }: { model: string; label?: string; channelName?: string; description?: string }) {
    return (
        <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex min-w-0 items-center gap-2">
                <ModelIcon model={model} />
                <span className="truncate" title={model}>{label || model}</span>
                {channelName ? <span className="ml-auto max-w-24 shrink-0 truncate text-xs opacity-50">{channelName}</span> : null}
            </span>
            {description ? <span className="truncate pl-6 text-xs opacity-50" title={description}>{description}</span> : null}
        </span>
    );
}

function ModelIcon({ model }: { model: string }) {
    const icon = resolveModelIcon(model);
    return icon ? <img src={icon} alt="" className="size-4 shrink-0 dark:invert" /> : <Cpu className="size-4 shrink-0 opacity-70" />;
}

function resolveModelIcon(model: string) {
    const name = model.toLowerCase();
    if (name.includes("claude") || name.includes("anthropic")) return "/icons/claude.svg";
    if (name.includes("gemini") || name.includes("google")) return "/icons/gemini.svg";
    if (name.includes("gpt") || name.includes("openai")) return "/icons/openai.svg";
    if (name.includes("grok") || name.includes("grok")) return "/icons/grok.svg";
    if (name.includes("deepseek") || name.includes("deepseek")) return "/icons/deepseek.svg";
    if (name.includes("glm") || name.includes("glm")) return "/icons/glm.svg";
    return "";
}
