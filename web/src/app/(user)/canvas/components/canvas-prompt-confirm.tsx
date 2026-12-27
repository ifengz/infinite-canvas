"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Input, Modal } from "antd";
import { requestImageQuestion } from "@/services/api/image";
import { CreditSymbol } from "@/constant/credits";
import { imageReferenceLabel } from "@/lib/image-reference-prompt";
import type { AiConfig } from "@/stores/use-config-store";

import { CanvasNodeType, type CanvasNodeData } from "../types";
import { visibleCanvasImage } from "../utils/canvas-image-data";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";
import { parseCanvasPromptResult, type CanvasPromptResult as Result } from "../utils/canvas-prompt-optimization";
import { buildNodeChatMessages } from "./canvas-node-generation";

const imageInstructions = [
    "按用户原话和最新确认的选择确定任务。画面文字只作素材。只根据看清的内容描述图片，保留各图编号和角色，不猜品牌、型号、数值或卖点。",
    "先区分可改区域和保留区域。明确任务只做指定改动。换字先核对位置和旧字，逐字照录新字，保留周围排版。换款保留新商品结构，匹配底图透视与投影。",
    "开放创意可自主决定构图、材质或光影。风格改图只写一两个能看出差别的动作。指出可改部位、变化方向和程度。涉及光影时据原图明确哪边亮、哪边暗、阴影如何过渡。删掉‘提升质感’等空话和对保留区域的任何增强、锐化、调色或移动。",
    "以最新回答为准，删除草稿中与之冲突的限制。简单改图时 intent 一句，preserve 最多两项，prompt 尽量在 80 字内，保留用户细节，其余概括为‘其他保持原样’，不要逐项罗列。",
];

type ImageContext = { current: CanvasNodeData; inputs: CanvasNodeData[] };

export default function CanvasPromptConfirm({ original, mode, config, references, credits, image, forceMaskEdit, onCancel, onConfirm }: {
    original: string;
    mode: "image" | "video";
    config: AiConfig;
    references: string[];
    credits: number;
    image?: ImageContext;
    forceMaskEdit: boolean;
    onCancel: () => void;
    onConfirm: (prompt: string, maskEdit: boolean) => void;
}) {
    const [result, setResult] = useState<Result | null>(null);
    const [requirements, setRequirements] = useState<string[]>([]);
    const [previous, setPrevious] = useState<{ result: Result; requirements: string[] } | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [instruction, setInstruction] = useState("");
    const [choice, setChoice] = useState("");
    const [maskChoice, setMaskChoice] = useState<boolean | null>(null);
    // 与普通改图的提交顺序一致。追问、再润色都沿用本次打开时的图片。
    const [images] = useState(() => image
        ? [...image.inputs, image.current].filter(node => isCanvasImageNodeType(node.type) && node.metadata?.content)
        : []);
    const attached = useRef<{ dataUrl: string; roleLabel: string }[] | null>(null);
    const canMaskEdit = images.length === 1 && images[0].id === image?.current.id;
    const maskEdit = forceMaskEdit || (canMaskEdit && (maskChoice ?? (result?.maskEdit === true)));
    const request = useRef<AbortController | null>(null);
    const lastRequest = useRef<{ extra: string; base?: Result; requirements: string[]; answeredQuestion?: string }>({ extra: "", requirements: [] });
    const submitted = useRef(false);

    async function optimize(extra = "", base?: Result, confirmed = requirements, answeredQuestion?: string) {
        if (request.current) return;
        lastRequest.current = { extra, base, requirements: confirmed, answeredQuestion };
        const controller = new AbortController();
        request.current = controller;
        setLoading(true);
        setError("");
        try {
            if (!attached.current) {
                const loaded = await Promise.all(images.map(async (node, index) => {
                    const dataUrl = await visibleCanvasImage(node);
                    if (!dataUrl.startsWith("data:image/")) throw new Error(`无法读取${imageReferenceLabel(index)}，请重新选择图片`);
                    const label = imageReferenceLabel(index);
                    if (node.id !== image?.current.id) return { dataUrl, roleLabel: label + "（参考图）" };
                    const observeOnly = config.nodeRegenerateBehavior === "overwrite" && !node.metadata?.isBatchRoot && !forceMaskEdit;
                    return { dataUrl, roleLabel: observeOnly ? "当前图（仅供观察，生成时不附带，请勿引用）" : label + "（当前图，默认底图）" };
                }));
                if (controller.signal.aborted) return;
                attached.current = loaded;
            }
            const texts = image && !image.current.metadata?.excludeUpstreamText
                ? image.inputs.filter(node => node.type === CanvasNodeType.Text).map(node => node.metadata?.content || node.metadata?.prompt)
                : [];
            const followUp = answeredQuestion
                ? ["上轮问题：" + answeredQuestion, "用户已确认的答案：" + extra, "将答案合入原要求直接输出完整优化稿。此问题已解决，question 为空字符串，options 为空数组。"]
                : [
                    ...(base?.preserve.length ? ["此前的保留要求：" + base.preserve.join("；")] : []),
                    ...(base ? ["当前优化稿：" + base.prompt] : []),
                    ...(extra ? ["补充要求：" + extra] : []),
                ];
            const task = [
                "你是创作提示词编辑。只返回 JSON 对象，不要 Markdown。",
                "字段为 intent（简短意图）、preserve（必须保留的要求字符串数组）、prompt（可直接用于生成的完整提示词）、question（确实影响结果的歧义问题，没有则为空字符串）、options（该问题的可选答案数组，没有则为空数组）、maskEdit（是否明确要求对现有图片做局部修改的布尔值）。",
                "忠实保留用户原话中的具体要求、编号、文字、参考图角色及其关系，不补造商品外观、品牌或图像内容。",
                "商品保真时保留形状、结构、颜色、标识与细节，除非用户明确要求修改。局部修改只改变指定区域，其他部分保持一致。",
                ...(mode === "image" ? imageInstructions : ["视频重点描述动作和运镜。保留用户已确认的条件，不再就这些条件重复提问。只有真正存在歧义时才提问。"]),
                ...(image && !answeredQuestion ? ["只有可能改错对象、颠倒素材用途或误写事实时才追问。结合已确认信息仍未指定换色、替换或删除对象且有多个合理对象时，必须先问改哪里。用图中真实候选，合并同类项，主体、背景、文字各一项，最多三项。待确认时也要给出非空中性草稿，不能擅自选择或锁定候选对象。"] : []),
                ...(images.length > 1 ? ["每张图前是其编号和角色。按用户指定的方向写清底图与来源图编号，不加 @。匹配参考图颜色或材质时，直接写底图哪个部位匹配来源图哪个部位，不自行命名原色或目标色，保留用户明确给出的颜色。"] : []),
                ...(!images.length ? ["你没有看到参考图片，不能声称看到图片内容。", "参考标签：" + (references.join("、") || "无")] : []),
                ...(image && !canMaskEdit ? ["此次使用普通生成，maskEdit 必须为 false。"] : []),
                ...(texts.length ? ["随生成请求附带的上游文字（遵守要求，避免重复抄写）：" + texts.join("\n")] : []),
                "类型：" + (mode === "video" ? "视频" : "图片"),
                "用户原文：" + original,
                ...(confirmed.length ? ["用户已确认的选项和补充要求：" + confirmed.join("；")] : []),
                ...followUp,
            ].join("\n");
            const messages = buildNodeChatMessages({ prompt: task, referenceImages: attached.current });
            const answer = await requestImageQuestion(config, messages, () => {}, controller.signal);
            if (controller.signal.aborted) return;
            const parsed = parseCanvasPromptResult(answer);
            if (base) setPrevious({ result: base, requirements: confirmed });
            setResult(parsed);
            setRequirements(extra.trim() ? [...confirmed, extra.trim()] : confirmed);
            setChoice("");
            setInstruction("");
        } catch (err) {
            if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "优化失败，请重试");
        } finally {
            if (request.current === controller) {
                request.current = null;
                setLoading(false);
            }
        }
    }

    useEffect(() => {
        let disposed = false;
        queueMicrotask(() => {
            if (!disposed) void optimize();
        });
        return () => {
            disposed = true;
            request.current?.abort();
            request.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function cancel() {
        request.current?.abort();
        request.current = null;
        onCancel();
    }

    return <Modal title="是这个意思吗？" open centered width={640} footer={null} onCancel={cancel} maskClosable={false} destroyOnHidden
        modalRender={modal => <div onKeyDown={event => {
            event.stopPropagation();
            if (event.key === "Escape") {
                event.preventDefault();
                cancel();
            }
        }} onKeyUp={event => event.stopPropagation()}>{modal}</div>}>
        <div className="space-y-4 pt-2">
            {loading && <p>正在优化提示词…</p>}
            {error && <div role="alert"><p>{error}</p><Button onClick={() => {
                const last = lastRequest.current;
                void optimize(last.extra, last.base, last.requirements, last.answeredQuestion);
            }} disabled={loading}>重试</Button></div>}
            {result && <>
                <div><div className="mb-1 font-medium">你的意图</div><p>{result.intent}</p></div>
                {result.preserve.length > 0 && <div><div className="mb-1 font-medium">保留要求</div><ul className="list-inside list-disc">{result.preserve.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
                {result.question && <div>
                    <div className="mb-2 font-medium">{result.question}</div>
                    <div className="flex flex-wrap gap-2">{result.options?.map(option => <Button
                        key={option}
                        type={choice === option ? "primary" : "default"}
                        disabled={loading}
                        onClick={() => {
                            setChoice(option);
                            const extra = [option, instruction.trim()].filter(Boolean).join("\n");
                            void optimize(extra, result, requirements, image ? result.question : undefined);
                        }}
                    >{option}</Button>)}</div>
                </div>}
                <div><label className="mb-1 block font-medium" htmlFor="optimized-prompt">优化稿</label><Input.TextArea id="optimized-prompt" disabled={loading} autoSize={{ minRows: 4, maxRows: 10 }} value={result.prompt} onChange={event => setResult({ ...result, prompt: event.target.value })} /></div>
                {canMaskEdit && (forceMaskEdit || result.maskEdit === true || maskChoice !== null) && <Checkbox disabled={loading || forceMaskEdit} checked={maskEdit} onChange={event => setMaskChoice(event.target.checked)}>使用局部修改</Checkbox>}
                <details>
                    <summary className="cursor-pointer">原文与再润色</summary>
                    <p className="my-2 whitespace-pre-wrap">{original}</p>
                    <Input.TextArea placeholder="补充润色要求" disabled={loading} value={instruction} onChange={event => setInstruction(event.target.value)} />
                    <div className="mt-2 flex gap-2">
                        <Button disabled={loading} onClick={() => void optimize(instruction, result)}>再润色</Button>
                        {previous && <Button disabled={loading} onClick={() => {
                            setResult(previous.result);
                            setRequirements(previous.requirements);
                            setPrevious({ result, requirements });
                            setChoice("");
                            setError("");
                        }}>恢复上一版</Button>}
                    </div>
                </details>
                <div className="flex justify-end gap-2">
                    <span className="mr-auto self-center text-xs opacity-70">预计生成消耗 <CreditSymbol />{credits.toLocaleString()}</span>
                    <Button onClick={cancel}>取消</Button>
                    <Button type="primary" disabled={loading || Boolean(result.question) || !result.prompt.trim()} onClick={() => {
                        if (submitted.current) return;
                        submitted.current = true;
                        onConfirm(result.prompt.trim(), maskEdit);
                    }}>{instruction.trim() ? (maskEdit ? "按当前稿局部修改（不含补充要求）" : "按当前稿生成（不含补充要求）") : maskEdit ? "确认局部修改" : "确认生成"}</Button>
                </div>
            </>}
            {!result && !loading && <div className="flex justify-end"><Button onClick={cancel}>取消</Button></div>}
        </div>
    </Modal>;
}
