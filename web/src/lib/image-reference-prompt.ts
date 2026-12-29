import type { ReferenceImage } from "@/types/image";

export const IMAGE_MASK_EDIT_PROMPT_PREFIX = "参考图中蓝色高亮覆盖区域是需要修改的位置，蓝色只是编辑标记，不要保留在最终图像中。只修改蓝色高亮区域，其他区域的构图、人物、文字、光影和风格保持不变。修改要求：";

export const IMAGE_NATIVE_MASK_EDIT_PROMPT_PREFIX = "仅修改遮罩指定的编辑区域，其余区域保持原样，不要保留遮罩痕迹。修改要求：";

// 单图整图改图前的强局部意图识别：用户明确要求只改局部、其他保持不变，但尚未涂选蒙版。
export function hasStrongLocalEditIntent(prompt: string) {
    const text = prompt.trim();
    if (!text || text.length > 600 || text.startsWith(IMAGE_MASK_EDIT_PROMPT_PREFIX)) return false;
    if (/怎么|如何|为什么|[？?]/.test(text)) return false;
    const clauses = text.split(/[，。；,;\n]/).map(item => item.trim()).filter(Boolean);
    const positive = clauses.filter(item => !/不要|别|无需|禁止|严禁|不用|请勿|不可|不允许|不(?:修改|更改|改变|改动|动|换|变)/.test(item)).join("，");
    if (/整张|整幅|全图|全局|整体(?:风格|色调|画面|背景)?|重新生成|重新设计|重做/.test(positive)) return false;
    if (/局部重绘|局部修改|严禁整图|禁止整图/.test(text)) return true;
    const localAction = /(?:只|仅)(?:需要|需)?(?:修改|更改|改动|编辑|调整|改|换)/.test(positive)
        || /[将把][^，。；]{1,16}(?:修改为|改成|改为|换成|替换为)/.test(positive);
    const preserve = /其他[^，。；]{0,10}(?:不要|别|不动|不变|保持|严禁)|其余[^，。；]{0,8}(?:不要|不动|不变|保持)|不要改(?:动)?其他|保持[^，。；]{0,10}(?:原样|不变|不动)|(?:面板|数字|文字|图标|logo|LED)[^，。；]{0,8}(?:不要|不能|别动|保持)/i.test(text);
    return Boolean(localAction && preserve);
}

export function imageReferenceLabel(index: number) {
    return `图片${index + 1}`;
}

// 单图快捷操作只去除已绑定的编号，其他引用保留给正常生成链路。
export function imageToolSuggestion(prompt: string, label: string) {
    if (!prompt || prompt.length > 160 || prompt.startsWith(IMAGE_MASK_EDIT_PROMPT_PREFIX)) return;
    const text = prompt.replace(/@?图片\d+/g, ref => ref.replace(/^@/, "") === label ? "" : ref).trim();
    if (/@|图片\d|图[二三四五六七八九十2-9]|提示词|怎么|如何|分析|[？?]/.test(text)) return;
    const requests = text.split(/[，。；,;\n]/).filter(part => !/不要|别|无需|禁止|不用|不需要|请勿|不(?:修改|更改|调整|改变|换|改)/.test(part)).join("，");
    if (/套图|一套.*图|商品图组/.test(requests)) return { tool: "商品套图", text } as const;
    if (/SKU|批量换色|多色|配色方案|[两二三四五六七八九十2-9]种颜?色|色[、，,和与].{0,4}色/i.test(requests)) return { tool: "SKU 批量替换", text } as const;
    if (/批量|一套|[多两二三四五六七八九十\d][张种款]|整张|整幅|整体|全图|全局|重新生成|重新设计/.test(text)) return;
    const partialEdit = /[只仅](?:需要|需)?(?:修改|调整|更改|改变|改|换|编辑)/.test(requests);
    const colorEdit = /(?:修改|更改|改变|调整|更换)[^，]*(?:颜色|配色)|(?:颜色|配色)(?:修改|更改|调整|换|改)/.test(requests);
    if (partialEdit || colorEdit || /局部修改|局部重绘|换色|换白底|改成|换成|改为|换为|换背景|更换背景|去掉|去除|擦除|替换/.test(requests)) return { tool: "涂选区域修改", text } as const;
}

export function productImageDraft(text: string) {
    const colors = /[深浅米亮墨奶天藏]?[红橙黄绿青蓝紫黑白灰粉棕金银咖]色/g;
    const variants = new Set<string>();
    const common = text.replace(/[^。；;\n]+/g, clause => {
        if (/不要|别|保留|保持|不变/.test(clause)) return clause;
        const targets = clause.split(/换成|改为|改成|换为/).pop() || "";
        const matches = targets.match(colors);
        if (!matches) return clause;
        for (const color of matches) variants.add(color);
        return clause.replace(targets, targets.replace(colors, "指定颜色").replace(/指定颜色([、，,和与\s]+指定颜色)+/g, "指定颜色"));
    });
    return { common, items: [...variants].join("\n") };
}

export function buildImageReferencePromptText(prompt: string, references: ReferenceImage[]) {
    const text = prompt.trim();
    if (!references.length) return text;
    const labels = references.map((_, index) => imageReferenceLabel(index));
    return `参考图片编号：${labels.join("、")}。请按这些编号理解提示词中的图片引用。\n\n${text}`;
}
