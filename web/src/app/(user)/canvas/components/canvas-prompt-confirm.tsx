"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, Modal } from "antd";
import { requestImageQuestion } from "@/services/api/image";
import { CreditSymbol } from "@/constant/credits";
import type { AiConfig } from "@/stores/use-config-store";

type Result = { intent: string; preserve: string[]; prompt: string; question?: string; options?: string[]; maskEdit?: boolean };

export default function CanvasPromptConfirm({ original, mode, config, references, credits, canMaskEdit, forceMaskEdit, onCancel, onConfirm }: {
    original: string;
    mode: "image" | "video";
    config: AiConfig;
    references: string[];
    credits: number;
    canMaskEdit: boolean;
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
    const maskEdit = forceMaskEdit || (canMaskEdit && (maskChoice ?? (result?.maskEdit === true)));
    const request = useRef<AbortController | null>(null);
    const lastRequest = useRef<{ extra: string; base?: Result; requirements: string[] }>({ extra: "", requirements: [] });
    const submitted = useRef(false);

    async function optimize(extra = "", base?: Result, confirmed = requirements) {
        if (request.current) return;
        lastRequest.current = { extra, base, requirements: confirmed };
        const controller = new AbortController();
        request.current = controller;
        setLoading(true);
        setError("");
        try {
            const task = [
                "你是创作提示词编辑。只返回 JSON 对象，不要 Markdown。",
                "字段为 intent（简短意图）、preserve（必须保留的要求字符串数组）、prompt（可直接用于生成的完整提示词）、question（确实影响结果的歧义问题，没有则为空字符串）、options（该问题的可选答案数组，没有则为空数组）、maskEdit（是否明确要求对现有图片做局部修改的布尔值）。",
                "忠实保留用户原话中的具体要求、编号、文字、参考图角色及其关系，不补造商品外观、品牌或图像内容。",
                "商品保真时保留形状、结构、颜色、标识与细节，除非用户明确要求修改。局部修改只改变指定区域，其他部分保持一致。",
                "视频重点描述动作和运镜。保留用户已确认的条件，不再就这些条件重复提问。只有真正存在歧义时才提问。你没有看到参考图片，不能声称看到图片内容。",
                "类型：" + (mode === "video" ? "视频" : "图片"),
                "参考标签：" + (references.join("、") || "无"),
                "用户原文：" + original,
                ...(base?.preserve.length ? ["此前的保留要求：" + base.preserve.join("；")] : []),
                ...(confirmed.length ? ["用户已确认的选项和补充要求：" + confirmed.join("；")] : []),
                ...(base ? ["当前优化稿：" + base.prompt] : []),
                ...(extra ? ["补充要求：" + extra] : []),
            ].join("\n");
            const answer = await requestImageQuestion(config, [{ role: "user", content: task }], () => {}, controller.signal);
            if (controller.signal.aborted) return;
            let parsed: Result;
            try {
                parsed = JSON.parse(answer.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, ""));
            } catch {
                throw new Error("模型返回的内容无法读取，请重试");
            }
            if (!parsed || typeof parsed !== "object" || typeof parsed.intent !== "string" || !parsed.intent.trim()
                || typeof parsed.prompt !== "string" || !parsed.prompt.trim()
                || !Array.isArray(parsed.preserve) || !parsed.preserve.every(item => typeof item === "string")
                || (parsed.question !== undefined && typeof parsed.question !== "string")
                || (parsed.options !== undefined && (!Array.isArray(parsed.options) || !parsed.options.every(item => typeof item === "string")))
                || (parsed.maskEdit !== undefined && typeof parsed.maskEdit !== "boolean")
                || (parsed.question && (!parsed.options?.length || parsed.options.some(item => !item.trim())))) {
                throw new Error("模型返回的内容不完整，请重试");
            }
            if (base?.question && extra && parsed.question === base.question) {
                throw new Error("模型未处理已选内容，请重试");
            }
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

    return <Modal title="是这个意思吗？" open centered width={640} footer={null} onCancel={cancel} destroyOnHidden
        modalRender={modal => <div onKeyDown={event => {
            event.stopPropagation();
            if (event.key === "Escape") {
                event.preventDefault();
                cancel();
            }
        }} onKeyUp={event => event.stopPropagation()}>{modal}</div>}>
        <div className="space-y-4 pt-2">
            {loading && <p>正在优化提示词…</p>}
            {error && <div role="alert"><p>{error}</p><Button onClick={() => void optimize(lastRequest.current.extra, lastRequest.current.base, lastRequest.current.requirements)} disabled={loading}>重试</Button></div>}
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
                            void optimize(extra, result);
                        }}
                    >{option}</Button>)}</div>
                </div>}
                <div><label className="mb-1 block font-medium" htmlFor="optimized-prompt">优化稿</label><Input.TextArea id="optimized-prompt" disabled={loading} autoSize={{ minRows: 4, maxRows: 10 }} value={result.prompt} onChange={event => setResult({ ...result, prompt: event.target.value })} /></div>
                {canMaskEdit && (forceMaskEdit || result.maskEdit === true || maskChoice !== null) && <label className="flex items-center gap-2"><input type="checkbox" disabled={loading || forceMaskEdit} checked={maskEdit} onChange={event => setMaskChoice(event.target.checked)} />使用局部修改</label>}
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
                            setInstruction("");
                            setChoice("");
                            setError("");
                        }}>恢复上一版</Button>}
                    </div>
                </details>
                <div className="flex justify-end gap-2">
                    <span className="mr-auto self-center text-xs opacity-70">预计生成消耗 <CreditSymbol />{credits.toLocaleString()}</span>
                    <Button onClick={cancel}>取消</Button>
                    <Button type="primary" disabled={loading || Boolean(error) || Boolean(result.question) || Boolean(instruction.trim()) || !result.prompt.trim()} onClick={() => {
                        if (submitted.current) return;
                        submitted.current = true;
                        onConfirm(result.prompt.trim(), maskEdit);
                    }}>{maskEdit ? "确认局部修改" : "确认生成"}</Button>
                </div>
            </>}
            {!result && !loading && <div className="flex justify-end"><Button onClick={cancel}>取消</Button></div>}
        </div>
    </Modal>;
}
