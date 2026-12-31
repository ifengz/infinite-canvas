"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Input, Modal, theme } from "antd";
import { Sparkles } from "lucide-react";
import { requestImageQuestion } from "@/services/api/image";
import { imageToDataUrl } from "@/services/image-storage";
import { CreditSymbol } from "@/constant/credits";
import { imageReferenceLabel } from "@/lib/image-reference-prompt";
import type { AiConfig } from "@/stores/use-config-store";

import { CanvasNodeType, type CanvasNodeData } from "../types";
import { visibleCanvasImage } from "../utils/canvas-image-data";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";
import { parseCanvasPromptResult, promptModelSupportsVision, resolvePromptTarget, type CanvasPromptResult as Result } from "../utils/canvas-prompt-optimization";
import { buildNodeChatMessages } from "./canvas-node-generation";

const imageInstructions = [
    "按用户原话和最新确认的选择确定任务。画面文字只作素材。只根据看清的内容描述图片，保留各图编号和角色，不猜品牌、型号、数值或卖点。",
    "先区分可改区域和保留区域。明确任务只做指定改动。换字先核对位置和旧字，逐字照录新字，保留周围排版。换款保留新商品结构，匹配底图透视与投影。",
    "开放创意可自主决定构图、材质或光影。风格改图只写一两个能看出差别的动作。指出可改部位、变化方向和程度。涉及光影时据原图明确哪边亮、哪边暗、阴影如何过渡。删掉‘提升质感’等空话和对保留区域的任何增强、锐化、调色或移动。",
    "以最新回答为准，删除草稿中与之冲突的限制。简单改图时 intent 一句，preserve 最多两项，prompt 尽量在 80 字内，保留用户细节，其余概括为‘其他保持原样’，不要逐项罗列。",
];

type ImageContext = { current: CanvasNodeData; inputs: CanvasNodeData[]; attachCurrentImage: boolean };
type ReviewImageContext = { node: CanvasNodeData; previewUrl: string };

async function loadReviewImageDataUrl(node: CanvasNodeData) {
    const raw = await imageToDataUrl({ dataUrl: node.metadata?.content, storageKey: node.metadata?.storageKey });
    if (!raw.startsWith("data:image/")) throw new Error("无法读取上一张结果图");
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("上一张结果图解码失败"));
        el.src = raw;
    });
    const scale = Math.min(1, 1536 / Math.max(image.naturalWidth, image.naturalHeight));
    if (scale === 1 && raw.length <= 2_500_000) return raw;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return raw;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.9);
}

export default function CanvasPromptConfirm({ open, original, mode, config, references, credits, image, reviewImage, forceMaskEdit, onCancel, onConfirm }: {
    open: boolean;
    original: string;
    mode: "image" | "video";
    config: AiConfig;
    references: string[];
    credits: number;
    image?: ImageContext;
    reviewImage?: ReviewImageContext | null;
    forceMaskEdit: boolean;
    onCancel: (reuse: boolean) => void;
    onConfirm: (prompt: string, maskEdit: boolean) => void;
}) {
    const [result, setResult] = useState<Result | null>(null);
    const initialResult = useRef<Result | null>(null);
    const [requirements, setRequirements] = useState<string[]>([]);
    const [previous, setPrevious] = useState<{ result: Result; requirements: string[] } | null>(null);
    const [loading, setLoading] = useState(true);
    const [elapsedSeconds, setElapsedSeconds] = useState(0);
    const [receiving, setReceiving] = useState(false);
    const [error, setError] = useState("");
    const [instruction, setInstruction] = useState("");
    const [choice, setChoice] = useState("");
    const [maskChoice, setMaskChoice] = useState<boolean | null>(null);
    // 与普通改图的提交顺序一致。追问、再润色都沿用本次打开时的图片。
    const [images] = useState(() => image
        ? [...image.inputs, image.current].filter(node => isCanvasImageNodeType(node.type) && node.metadata?.content)
        : []);
    const attached = useRef<{ dataUrl: string; roleLabel: string }[] | null>(null);
    const reviewAttached = useRef<{ dataUrl: string; roleLabel: string }[] | null>(null);
    const canSeeImages = promptModelSupportsVision(config.model, config.visionModels);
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
        setElapsedSeconds(0);
        setReceiving(false);
        setError("");
        try {
            if (!attached.current) {
                const loaded = canSeeImages ? await Promise.all(images.map(async (node, index) => {
                    const dataUrl = await visibleCanvasImage(node);
                    if (!dataUrl.startsWith("data:image/")) throw new Error(`无法读取${imageReferenceLabel(index)}，请重新选择图片`);
                    const label = imageReferenceLabel(index);
                    if (node.id !== image?.current.id) return { dataUrl, roleLabel: label + "（参考图）" };
                    const observeOnly = image.attachCurrentImage === false && !forceMaskEdit;
                    return { dataUrl, roleLabel: observeOnly ? "当前图（仅供观察，生成时不附带，请勿引用）" : label + "（当前图，默认底图）" };
                })) : [];
                if (reviewImage) {
                    try {
                        const reviewDataUrl = await loadReviewImageDataUrl(reviewImage.node);
                        reviewAttached.current = [{ dataUrl: reviewDataUrl, roleLabel: "上一张结果图（仅供对比分析，本次生成不附带，不要在 prompt 中为它编图号或引用它）" }];
                    } catch {
                        reviewAttached.current = [];
                    }
                } else reviewAttached.current = [];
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
                ...(canSeeImages && mode === "image" ? imageInstructions : canSeeImages ? ["视频重点描述动作和运镜。保留用户已确认的条件，不再就这些条件重复提问。只有真正存在歧义时才提问。"] : ["你未收到图片，只根据用户原文、保留要求和参考标签润色，不描述或臆测图中物体。保留用户已确认的条件。"]),
                ...(image && !answeredQuestion && canSeeImages && !reviewImage ? ["只有可能改错对象、颠倒素材用途或误写事实时才追问。换色、替换或删除未指定对象且有多个合理对象时必须问改哪里，即使主体很突出。选项用图中真实对象，合并同类项，最多三项。只缺修改对象且各选项共用操作和保留要求时，prompt 用一次 {{target}} 代表待选对象，例如‘仅将{{target}}改为绿色，其他保持原样。’，options 只列能直接填入的对象名称。其他情况直接写完整稿。"] : image && !answeredQuestion && !reviewImage ? ["仅当关键条件缺失时才追问，选项只取自用户原文或参考标签，不猜测图中物体。"] : []),
                ...(canSeeImages && images.length > 1 ? ["每张图前是其编号和角色。按用户指定的方向写清底图与来源图编号，不加 @。匹配参考图颜色或材质时，直接写底图哪个部位匹配来源图哪个部位，不自行命名原色或目标色，保留用户明确给出的颜色。"] : []),
                ...(!canSeeImages || !images.length ? ["你没有看到参考图片，不能声称看到图片内容。", "参考标签：" + (references.join("、") || "无")] : []),
                ...(image && !canMaskEdit ? ["此次使用普通生成，maskEdit 必须为 false。"] : []),
                ...(texts.length ? ["随生成请求附带的上游文字（遵守要求，避免重复抄写）：" + texts.join("\n")] : []),
                ...(reviewImage && canSeeImages ? [
                    "消息里最后附带的一张是「上一张结果图」，只供你对比分析，本次生成不会附带它。参考图图号仍只按前面的参考图计算，prompt 中禁止给上一张结果图编图号或引用它。",
                    "用户这次输入的 prompt 与上一张结果图所用 prompt 相同。请对比上一张结果图和参考图，找出上一张里模型容易随机变样或偏离参考的地方（如文字或字形、元素数量与指向、标题样式、背景多余物体、产品横杆或结构细节）。保持用户的创作方向、风格、画面文字和明确要求不变，只把这些容易跑偏的地方写成明确约束加进 prompt，并在 preserve 列出 2～4 条锁定重点；不要为了显得不同而改写无关内容。",
                    "完整保留用户原文中的所有细节、画面文案、版式要求和参考图引用，不要概括为“其他保持原样”，也不要压缩到 80 字以内；只在此基础上追加锁定约束。",
                    "本次直接给出完整可确认的 prompt，不要使用 {{target}} 占位符，question 留空字符串、options 留空数组，不要向用户提问。",
                ] : reviewImage ? ["当前模型不支持识图，未提供上一张结果图图像，不得声称看过或对比过图片；按用户原文做文字优化。"] : []),
                "类型：" + (mode === "video" ? "视频" : "图片"),
                "用户原文：" + original,
                ...(canSeeImages && image && images.length && !base && !extra && !reviewImage ? ["先核对原文是否明确指定改哪里。仅说‘换成某颜色’且图中有主体和背景时，严禁默认主体。必须给出 question 和 options，prompt 只写‘仅将{{target}}改为用户指定的颜色，其他保持原样。’并把颜色换成用户原话中的具体色名。"] : []),
                ...(confirmed.length ? ["用户已确认的选项和补充要求：" + confirmed.join("；")] : []),
                ...followUp,
            ].join("\n");
            const messages = buildNodeChatMessages({ prompt: task, referenceImages: [...(attached.current || []), ...(canSeeImages ? (reviewAttached.current || []) : [])] });
            const answer = await requestImageQuestion(
                { ...config, systemPrompt: "", systemPrompts: { ...config.systemPrompts, text: "" } },
                messages,
                (text) => { if (text) setReceiving(true); },
                controller.signal,
                { disableThinking: config.promptThinkingEnabled !== true },
            );
            if (controller.signal.aborted) return;
            const parsed = parseCanvasPromptResult(answer);
            if (!base) initialResult.current = parsed;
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

    // 仅在弹窗打开时发起请求，避免后台静默预取占用渠道并发。取消、换图或改字卸载时中断请求。
    useEffect(() => {
        if (!open || request.current || result || error) return;
        const timer = window.setTimeout(() => void optimize(), 0);
        return () => window.clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    useEffect(() => {
        if (!open || !loading) return;
        const timer = window.setInterval(() => setElapsedSeconds(value => value + 1), 1000);
        return () => window.clearInterval(timer);
    }, [open, loading]);

    useEffect(() => () => request.current?.abort(), []);

    function cancel() {
        request.current?.abort();
        request.current = null;
        onCancel(Boolean(result && result === initialResult.current && !previous && !loading && !error && !instruction && maskChoice === null));
    }

    function skipOptimization() {
        request.current?.abort();
        request.current = null;
        if (submitted.current) return;
        submitted.current = true;
        onConfirm(original.trim(), maskEdit);
    }

    const { token } = theme.useToken();

    if (!open) return null;

    const title = result?.question || (loading ? "正在使用AI优化提示词，马上完成..." : error && !result ? "优化失败" : "确认提示词");
    const showMask = canMaskEdit && (forceMaskEdit || result?.maskEdit === true || maskChoice !== null);
    return <Modal title={title} open centered width={500} footer={null} onCancel={cancel} mask={{ closable: false }}
        modalRender={modal => <div onKeyDown={event => {
            event.stopPropagation();
            if (event.key === "Escape") {
                event.preventDefault();
                cancel();
            }
        }} onKeyUp={event => event.stopPropagation()}>{modal}</div>}>
        <div className="flex flex-col gap-3 pt-1">
            {reviewImage && <div className="flex items-center gap-3 rounded-lg px-3 py-2" style={{ background: token.colorFillQuaternary }}>
                <img src={reviewImage.previewUrl} alt="上一张结果图" className="size-12 shrink-0 rounded-md object-cover" />
                <div className="min-w-0 text-xs leading-5" style={{ color: token.colorTextSecondary }}>
                    <div style={{ color: token.colorText }}>{canSeeImages ? "AI 已参考上一张结果优化（生成时不附带这张图）" : "当前优化模型不支持识图，本次按文字优化"}</div>
                    {result && <div className="truncate">重点：{result.preserve.slice(0, 3).join("、") || result.intent}</div>}
                </div>
            </div>}
            {loading && !result && <div role="status" aria-live="polite" className="flex flex-col items-center justify-center gap-4 py-6">
                <style>{`
                    @keyframes prompt-opt-spin { to { transform: rotate(360deg); } }
                    @keyframes prompt-opt-breathe { 0%, 100% { transform: scale(1); opacity: .55; } 50% { transform: scale(1.18); opacity: .95; } }
                    @keyframes prompt-opt-slide { 0% { transform: translateX(-110%); } 100% { transform: translateX(310%); } }
                    @keyframes prompt-opt-dot { 0%, 60%, 100% { transform: translateY(0); opacity: .45; } 30% { transform: translateY(-4px); opacity: 1; } }
                `}</style>
                <div className="relative grid size-14 place-items-center">
                    <span className="absolute inset-0 rounded-full motion-safe:animate-[prompt-opt-breathe_1.8s_ease-in-out_infinite]" style={{ background: token.colorPrimaryBg }} />
                    <span className="absolute inset-1 rounded-full motion-safe:animate-[prompt-opt-spin_1.4s_linear_infinite]" style={{ background: `conic-gradient(from 0deg, transparent 15%, ${token.colorPrimary}, transparent 85%)`, maskImage: "radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px))", WebkitMaskImage: "radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px))" }} />
                    <Sparkles className="relative size-6 motion-safe:animate-[prompt-opt-breathe_1.8s_ease-in-out_infinite]" style={{ color: token.colorPrimary }} />
                </div>
                <div className="flex flex-col items-center gap-3">
                    <div className="h-1 w-56 overflow-hidden rounded-full" style={{ background: token.colorFillSecondary }}>
                        <div className="h-full w-1/3 rounded-full motion-safe:animate-[prompt-opt-slide_1.5s_ease-in-out_infinite]" style={{ background: `linear-gradient(90deg, transparent, ${token.colorPrimary}, transparent)` }} />
                    </div>
                    <div className="flex items-center gap-1 text-xs" style={{ color: token.colorTextSecondary }}>
                        <span>{receiving ? "已收到模型回复，正在生成优化稿" : "AI 正在理解画面与意图"}（已等待 {elapsedSeconds}s）</span>
                        {[0, 1, 2].map(i => <span key={i} className="inline-block size-1 rounded-full motion-safe:animate-[prompt-opt-dot_1.2s_ease-in-out_infinite]" style={{ background: token.colorPrimary, animationDelay: `${i * 0.15}s` }} />)}
                    </div>
                    {elapsedSeconds >= 15 && <p className="m-0 text-xs" style={{ color: token.colorTextSecondary }}>模型响应较慢，可继续等待，或直接跳过优化用原文生成</p>}
                </div>
                <Button size="small" onClick={skipOptimization} disabled={!original.trim()}>跳过优化直接生成</Button>
            </div>}
            {error && <div role="alert" className="flex flex-col gap-3">
                <p className="m-0">{error}</p>
                <div className="flex flex-wrap gap-2">
                    <Button onClick={() => {
                        const last = lastRequest.current;
                        void optimize(last.extra, last.base, last.requirements, last.answeredQuestion);
                    }} disabled={loading}>重试</Button>
                    <Button onClick={skipOptimization} disabled={loading || !original.trim()}>跳过优化直接生成</Button>
                </div>
            </div>}
            {result && <>
                {result.question ? (
                    <div className="flex flex-wrap gap-2">{result.options?.map(option => <Button
                        key={option}
                        loading={loading && choice === option}
                        type={choice === option ? "primary" : "default"}
                        disabled={loading}
                        onClick={() => {
                            const resolved = image && result === initialResult.current && !instruction.trim() && resolvePromptTarget(result, option);
                            if (resolved) {
                                setPrevious({ result, requirements });
                                setRequirements([...requirements, option]);
                                setResult(resolved);
                                setError("");
                                return;
                            }
                            setChoice(option);
                            const extra = [option, instruction.trim()].filter(Boolean).join("\n");
                            void optimize(extra, result, requirements, image ? result.question : undefined);
                        }}
                    >{option}</Button>)}</div>
                ) : (
                    <Input.TextArea id="optimized-prompt" aria-label="优化稿" disabled={loading} autoSize={{ minRows: 2, maxRows: 8 }} value={result.prompt} onChange={event => setResult({ ...result, prompt: event.target.value })} />
                )}
                <details>
                    <summary className="cursor-pointer text-xs opacity-75">原文与再润色</summary>
                    <div className="my-2 space-y-1 whitespace-pre-wrap text-sm">
                        <p>原文 · {original}</p>
                        <p>意图 · {result.intent}</p>
                        {result.preserve.length > 0 && <p>保留 · {result.preserve.join("、")}</p>}
                    </div>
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
                {!result.question && <div className="flex flex-wrap items-center justify-end gap-2">
                    {showMask && <div className="mr-auto"><Checkbox disabled={loading || forceMaskEdit} checked={maskEdit} onChange={event => setMaskChoice(event.target.checked)}>局部修改</Checkbox></div>}
                    {credits > 0 && <span className="text-xs opacity-70">预计 <CreditSymbol />{credits.toLocaleString()}</span>}
                    <Button onClick={cancel}>取消</Button>
                    <Button type="primary" disabled={loading || !result.prompt.trim()} onClick={() => {
                        if (submitted.current) return;
                        submitted.current = true;
                        onConfirm(result.prompt.trim(), maskEdit);
                    }}>{instruction.trim() ? (maskEdit ? "按当前稿局部修改（不含补充要求）" : "按当前稿生成（不含补充要求）") : maskEdit ? "确认局部修改" : "确认生成"}</Button>
                </div>}
            </>}
            {!result && !loading && <div className="flex justify-end"><Button onClick={cancel}>取消</Button></div>}
        </div>
    </Modal>;
}
