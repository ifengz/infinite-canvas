"use client";

import { useEffect, useRef, useState } from "react";
import { App, Button, Checkbox, Form, Input, Modal } from "antd";
import { FileText, Save, Sparkles } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { requestCanvasSkillReview } from "@/services/api/canvas-agent";
import { imageToDataUrl } from "@/services/image-storage";
import { useAgentSkillStore, type AgentSkillCreateInput } from "@/stores/use-agent-skill-store";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import type { CanvasAgentConfig, CanvasAgentContent, CanvasAgentSkillSelection } from "../types";
import { canvasModelConfig } from "../utils/canvas-model-selection";
import { isReviewImage, reviewRecords, type traceCanvasSkill } from "../utils/canvas-skill-review";
import { CanvasSkillFields } from "./canvas-agent-skill-popover";

export type SkillReview = ReturnType<typeof traceCanvasSkill> & { intent?: string; onSaved?: (skill: CanvasAgentSkillSelection) => void };

export function CanvasSkillReview({ review, apiMode, onClose }: { review: SkillReview; apiMode: CanvasAgentConfig["textApiMode"]; onClose: () => void }) {
    const { message } = App.useApp();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const config = canvasModelConfig(useEffectiveConfig(), "text");
    const model = config.model;
    const importSkill = useAgentSkillStore((state) => state.importSkill);
    const [excluded, setExcluded] = useState<number[]>([]);
    const [intent, setIntent] = useState(review.intent || "");
    const [vision, setVision] = useState(false);
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState<AgentSkillCreateInput>();
    const controller = useRef<AbortController | null>(null);
    const records = reviewRecords(review.steps, excluded);
    const images = review.steps.filter(({ node, index }) => !excluded.includes(index) && isReviewImage(node));
    const token = useUserStore((state) => state.token);
    const initialToken = useRef(token);
    useEffect(() => () => controller.current?.abort(), []);

    const generate = async () => {
        if (busy || controller.current) return;
        const request = { ...config, apiMode };
        if (!request.activeChannelId || !useConfigStore.getState().isAiConfigReady(request, model)) return message.warning("请先配置文本模型");
        if (!vision && !intent.trim() && !records.some((step) => step.prompt)) return message.warning("没有可用提示词，请补充制作方法或附上图片");
        const abort = new AbortController();
        controller.current = abort;
        setBusy(true);
        try {
            const text = JSON.stringify({ intent: intent.trim(), steps: records, gaps: review.warnings });
            const content: CanvasAgentContent = [{ type: "text", text }];
            if (vision) {
                for (const { node, index } of images) {
                    abort.signal.throwIfAborted();
                    const url = await imageToDataUrl({ dataUrl: node.metadata?.content, storageKey: node.metadata?.storageKey });
                    if (!url.startsWith("data:image/")) throw new Error(`无法读取第 ${index} 项图片，请检查素材`);
                    content.push({ type: "text", text: `步骤 ${index} 的图片` }, { type: "image_url", image_url: { url } });
                }
            }
            if (initialToken.current !== useUserStore.getState().token) throw new Error("账号已变化，请重新打开复盘");
            const result = await requestCanvasSkillReview(request, vision ? content : text, abort.signal);
            if (initialToken.current !== useUserStore.getState().token) throw new Error("账号已变化，请重新打开复盘");
            if (!abort.signal.aborted) setDraft(result);
        } catch (error) {
            if (!abort.signal.aborted) message.error(error instanceof Error ? error.message : "提炼失败");
        } finally {
            controller.current = null;
            setBusy(false);
        }
    };

    const save = async (values: AgentSkillCreateInput) => {
        if (busy) return;
        if (token !== initialToken.current) return message.error("账号已变化，请重新打开复盘");
        setBusy(true);
        try {
            const { skill, reused } = await importSkill(values);
            review.onSaved?.({ id: skill.id, name: skill.name, source: skill.source });
            message.success(reused ? "已复用相同的 Skill" : "已保存到「我的」Skill");
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败");
        } finally {
            setBusy(false);
        }
    };

    return (
        <Modal open title={draft ? "确认 Skill 草稿" : "创作复盘"} width={draft ? 920 : 600} footer={null} onCancel={() => { if (!busy || !draft) onClose(); }}>
            {draft ? (
                <Form layout="vertical" requiredMark={false} initialValues={draft} onFinish={save}>
                    <div className="mb-3 text-xs opacity-70">同名同正文将复用已有 Skill，仅更新本次填写的描述和封面。</div>
                    <CanvasSkillFields>
                        <Button htmlType="submit" type="primary" loading={busy} icon={<Save className="size-4" />}>保存到我的 Skill</Button>
                    </CanvasSkillFields>
                </Form>
            ) : (
                <div className="flex flex-col gap-3">
                    <div className="text-xs opacity-70">按当前连线回溯 · 已选 {records.length} / {review.steps.length} 项</div>
                    {records.some((record) => !('prompt' in record)) && <div role="status" className="text-xs">已隐藏引用排除文案的下游标题和提示词。所选图片仍可能含有该文案。</div>}
                    {review.warnings.length > 0 && <div role="status" className="text-xs">{review.warnings.join("；")}</div>}
                    <div className="thin-scrollbar max-h-[42vh] overflow-auto">
                        {review.steps.map(({ node, index, role, inputs, prompt }) => (
                            <label key={node.id} className="flex items-center gap-3 border-b py-2" style={{ borderColor: theme.node.stroke }}>
                                <input type="checkbox" aria-label={`包含 ${node.title}`} checked={!excluded.includes(index)} disabled={busy || role === "成品"} onChange={(event) => setExcluded(event.target.checked ? excluded.filter((item) => item !== index) : [...excluded, index])} />
                                {isReviewImage(node) ? <img className="size-12 shrink-0 rounded-md object-contain" src={node.metadata?.content} alt={node.title} /> : <FileText className="size-5 shrink-0" />}
                                <div className="min-w-0 space-y-1 text-xs">
                                    <div className="truncate font-medium">{index}. {role} · {node.title}</div>
                                    <div className="truncate opacity-65">{[inputs.length ? `来源 ${inputs.join("、")}` : "", node.metadata?.model, node.metadata?.size, node.metadata?.quality].filter(Boolean).join(" · ")}</div>
                                    <div className="line-clamp-2 break-words" title={prompt}>{prompt || "未记录提示词"}</div>
                                </div>
                            </label>
                        ))}
                    </div>
                    <Input.TextArea rows={2} disabled={busy} value={intent} onChange={(event) => setIntent(event.target.value)} aria-label="复盘意图" placeholder="想保留什么？例如：保留自然光和构图，商品可替换" />
                    <Checkbox disabled={busy} checked={vision} onChange={(event) => setVision(event.target.checked)}>发送所选 {images.length} 张图片，比较画面变化（需视觉模型）</Checkbox>
                    <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs opacity-65">{model || "未配置文本模型"} · {vision ? "图文复盘" : "仅发送文字记录"}</span>
                        <Button type="primary" loading={busy} icon={<Sparkles className="size-4" />} onClick={() => void generate()}>提炼 Skill 草稿</Button>
                    </div>
                </div>
            )}
        </Modal>
    );
}
