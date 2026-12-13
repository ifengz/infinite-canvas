"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { App, Button } from "antd";
import { Sparkles, Square } from "lucide-react";

import { ModelPicker, useModelOptions } from "@/components/model-picker";
import { requestImageQuestion } from "@/services/api/image";
import { formatDuration } from "@/lib/image-utils";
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

export function TaskElapsed() {
    const [elapsed, setElapsed] = useState(0);
    useEffect(() => {
        const start = Date.now();
        const timer = window.setInterval(() => setElapsed(Date.now() - start), 1000);
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
        window.addEventListener("beforeunload", warn);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener("beforeunload", warn);
        };
    }, []);
    return <span className="tabular-nums text-muted-foreground">{formatDuration(elapsed)} · 离开将中断</span>;
}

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
    const [stage, setStage] = useState("");
    const [suggestion, setSuggestion] = useState("");
    const running = !!stage;

    const [automatic, setAutomatic] = useState(false);
    useLayoutEffect(() => {
        setSuggestion("");
        return () => pending.current?.abort();
    }, [selected, plan, purpose, images, prompt, token, config.channelMode, option?.key, attach, disabled]);

    async function submit(suggest = false) {
        if (disabled || pending.current || (!prompt.trim() && !(suggest ? plan || attach : !plan && attach))) return;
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
        setSuggestion("");
        setStage(suggest ? "正在构思商品场景" : "等待模型响应");
        onRunning(true);
        try {
            const messages = planMessages({ prompt, purpose, images, attach, plan, selected }, suggest);
            const answer = await requestImageQuestion(requestConfig, messages, () => {
                if (!controller.signal.aborted) setStage(suggest ? "正在撰写提示词" : selected === null ? "正在接收场景" : "正在接收部件");
            }, controller.signal);
            if (controller.signal.aborted) return;
            if (suggest) {
                if (!answer.trim() || answer === "没有返回内容" || answer.length > 6000) throw new Error("未获得有效的推荐词");
                setSuggestion(answer.trim());
                return;
            }
            onApply(readPlan(answer, plan, selected), automatic);
        } catch (error) {
            if (!controller.signal.aborted) {
                message.error(error instanceof SyntaxError ? "模型未返回有效的 JSON" : error instanceof Error ? error.message : "生成失败");
            }
        } finally {
            pending.current = null;
            setStage("");
            onRunning(false);
        }
    }

    return (
        <div className="@container">
            {suggestion && <div className="mb-2 border-b pb-2 text-xs">
                <p className="max-h-32 overflow-auto break-words whitespace-pre-wrap leading-5">{suggestion}</p>
                <div className="mt-1 flex justify-end gap-4"><button onClick={() => setSuggestion("")}>放弃</button><button className="font-medium text-primary" onClick={() => { onPrompt(suggestion); setSuggestion(""); }}>采用推荐词</button></div>
            </div>}
            {running && <div className="mb-2 flex flex-wrap items-center gap-2 text-xs" role="status"><span>{stage}</span><TaskElapsed /><progress className="h-1 min-w-12 flex-1 accent-primary" /></div>}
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
                        <Button icon={<Square size={13} />} onClick={() => pending.current?.abort()}>停止</Button>
                    ) : <>
                        <button className="flex items-center gap-1 text-xs text-primary disabled:opacity-40" title="使用所选渠道生成建议，可能产生费用" disabled={disabled || (!prompt.trim() && !attach && !plan)} onClick={() => void submit(true)}><Sparkles size={14} />AI 推荐</button>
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
