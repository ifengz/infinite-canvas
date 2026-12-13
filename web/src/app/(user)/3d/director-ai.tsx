"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { App, Button } from "antd";
import { Sparkles, Square } from "lucide-react";

import { ModelPicker, useModelOptions } from "@/components/model-picker";
import { requestImageQuestion } from "@/services/api/image";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { planMessages, readPlan, supportsDirectorImages } from "./director-model";
import type { Plan } from "./code-film";

type Props = {
    prompt: string;
    onPrompt: (prompt: string) => void;
    images: string[];
    purpose: string;
    plan?: Plan;
    selected: number | null;
    onApply: (plan: Plan, automatic: boolean) => void;
    onRunning: (running: boolean) => void;
    disabled: boolean;
};

export function DirectorAI({ prompt, onPrompt, images, purpose, plan, selected, onApply, onRunning, disabled }: Props) {
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const openConfig = useConfigStore((state) => state.openConfigDialog);
    const isReady = useConfigStore((state) => state.isAiConfigReady);
    const { channelOptions, token } = useModelOptions(config, "text", false);
    const [choice, setChoice] = useState<{ model: string; channelId?: string; mode: string }>();
    const current = choice ?? { model: config.textModel, channelId: config.textChannelId, mode: config.channelMode };
    const option = channelOptions.find((item) => current.mode === config.channelMode && item.channelId && item.channelId === current.channelId && item.model === current.model);
    const canAttach = images.length > 0 && option && supportsDirectorImages(option.model, option.protocol);
    const [consent, setConsent] = useState<{ channel: string; images: string[] }>();
    const attach = Boolean(canAttach && consent?.channel === option?.key && consent?.images === images);
    const pending = useRef<AbortController | null>(null);
    const [running, setRunning] = useState(false);

    const [automatic, setAutomatic] = useState(false);
    useLayoutEffect(() => () => pending.current?.abort(), [selected, plan, purpose, images, prompt, token, config.channelMode, option?.key, attach, disabled]);

    async function submit() {
        if (disabled || pending.current || (!prompt.trim() && (!attach || plan))) return;
        if (!option?.channelId || !token) {
            message.warning(channelOptions.length ? "请先选择可用的模型和渠道" : "暂无可用文本模型，请先配置渠道");
            if (!channelOptions.length) openConfig();
            return;
        }
        const { model, channelId } = option;
        const requestConfig = { ...config, model, textModel: model, textChannelId: channelId, activeChannelId: channelId };
        if (!isReady(requestConfig, model)) {
            message.warning("当前渠道配置不完整");
            openConfig();
            return;
        }
        const controller = new AbortController();
        pending.current = controller;
        setRunning(true);
        onRunning(true);
        try {
            const messages = planMessages({ prompt, purpose, images, attach, plan, selected });
            const answer = await requestImageQuestion(requestConfig, messages, () => {}, controller.signal);
            if (controller.signal.aborted) return;
            onApply(readPlan(answer, plan, selected), automatic);
        } catch (error) {
            if (!controller.signal.aborted) {
                message.error(error instanceof SyntaxError ? "模型未返回有效的 JSON" : error instanceof Error ? error.message : "生成失败");
            }
        } finally {
            pending.current = null;
            setRunning(false);
            onRunning(false);
        }
    }

    return (
        <div className="@container">
            <textarea aria-label="商品场景提示词" value={prompt} rows={2} maxLength={6000} disabled={disabled || running}
                placeholder={selected !== null ? `仅修改「${plan?.objects[selected]?.name ?? "选中部件"}」，例如换成拉丝不锈钢…` : plan ? "想调整哪些结构、材质或机位？" : "描述商品尺寸、结构和摆放环境，或附上参考图…"}
                className="block w-full resize-none bg-transparent px-1 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
                onChange={(event) => onPrompt(event.target.value)} />
            <div className="mt-2 flex flex-wrap items-center gap-2">
                <div inert={running || disabled} className="min-w-0 flex-1 @min-[620px]:max-w-80">
                    <ModelPicker config={config} capability="text" value={option?.model} channelId={option?.channelId} fullWidth
                        placeholder={channelOptions.length ? "选择模型和渠道" : "暂无可用文本模型"}
                        onMissingConfig={() => openConfig()}
                        onChange={(model, channelId) => {
                            setConsent(undefined);
                            setChoice({ model, channelId, mode: config.channelMode });
                        }} />
                </div>
                {canAttach ? (
                    <label className="flex cursor-pointer items-center gap-1 text-xs" title={`发送给 ${option.channelName}`}>
                        <input type="checkbox" checked={attach} disabled={running || disabled}
                            onChange={(event) => setConsent(event.target.checked ? { channel: option.key, images } : undefined)} />
                        发送 {images.length} 张图
                    </label>
                ) : <span className="text-xs text-muted-foreground">仅文字</span>}
                <div className="ml-auto flex basis-full flex-wrap items-center justify-end gap-2 @min-[620px]:basis-auto">
                    {running ? (
                        <Button icon={<Square size={13} />} onClick={() => pending.current?.abort()}>建模中 · 停止</Button>
                    ) : <>
                        <select aria-label="渲染方式" className="h-8 bg-background px-1 text-xs" disabled={disabled} value={automatic ? "auto" : "review"} onChange={event => setAutomatic(event.target.value === "auto")}>
                            <option value="review">先看模型</option><option value="auto">自动渲染</option>
                        </select>
                        <Button type="primary" disabled={disabled || (!prompt.trim() && (!attach || !!plan))} icon={<Sparkles size={15} />} onClick={() => void submit()}>
                            {selected !== null ? "修改部件" : plan ? "调整场景" : "AI 建模"}
                        </Button>
                    </>}
                </div>
            </div>
        </div>
    );
}
