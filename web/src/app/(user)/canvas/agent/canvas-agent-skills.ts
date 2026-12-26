import type { CanvasAgentPhase } from "../types";
import { serializeCanvasAgentContext, type CanvasAgentContext } from "./canvas-agent-context";
import { AUDIO_SKILL } from "./skills/audio";
import { CORE_SKILL } from "./skills/core";
import { IMAGE_SKILL } from "./skills/image";
import { IMAGE_CHARACTER_SHEET_SKILL } from "./skills/image-character-sheet";
import { IMAGE_STORYBOARD_SKILL } from "./skills/image-storyboard";
import { ORGANIZE_SKILL } from "./skills/organize";
import { SCRIPT_SKILL } from "./skills/script";
import { VIDEO_SKILL } from "./skills/video";
import { VIDEO_EDITING_SKILL } from "./skills/video-editing";
import { VIDEO_EXTENSION_SKILL } from "./skills/video-extension";
import { VIDEO_MULTI_SHOT_SKILL } from "./skills/video-multi-shot";
import { VIDEO_SINGLE_SHOT_SKILL } from "./skills/video-single-shot";
import { WORKFLOW_SKILL } from "./skills/workflow";

// 精简改编自 Serge Shima 的 Visual Skills，按需加载风格分析部分。
// https://github.com/smixs/visual-skills/blob/main/image/references/vision-decomposer.md (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/)
const STYLE_SKILL = `【参考图风格提取】
以本轮真实附图为依据，逐张区分主体、构图与风格来源。缺图或无法看图时说明缺口，不能根据文件名推测。
观察主色与点缀色占比、明暗对比、光线方向、主体大小与留白、字体层级、材质和边缘。只挑影响最大的特征，不虚构精确色值、品牌或镜头参数。
提炼可迁移的视觉规则，分清保留项和可替换项。单纯提取时简短给出风格要点和含{主体}占位符的可复用提示词。用户要探索时给出有差异的方向。对照成品纠偏时只改产生差异的描述。
明确要求出图时沿用已有图片工具，按 sourceNodeIds 顺序绑定每张图的角色。只迁移指定视觉特征，保留目标商品结构和文字。`;

export function referenceStyleIntent(text: string) {
    if (/(?:不要|无需|别)(?:提取|分析|参考|迁移)|风格不变|分析视频/.test(text)) return;
    const extract = /(?:提取|提炼|拆解|分析|反推|总结|简述|对比).{0,24}(?:风格|配色|构图|提示词)|风格提取|反推提示词|风格(?:纠偏|偏差)/.test(text);
    const apply = /(?:参考|借用|沿用|复用|套用|迁移|仿照).{0,24}(?:风格|光影|构图|配色)|(?:风格|光影|构图|配色).{0,12}(?:迁移|用到|套到|应用到)/.test(text);
    if (!extract && !apply) return;
    if (/只(?:需|要)?(?:分析|提取|反推|给我提示词)|(?:不(?:要)?|别|无需)(?:出图|生图|生成|改图)|怎么|如何/.test(text)) return "inspect";
    if (/生图|出图|生成.{0,8}(?:图|张)|做一张|改成|用到|套到|应用到/.test(text)) return "apply";
    return extract ? "inspect" : "apply";
}

export function buildCanvasAgentSkillPrompt(phase: CanvasAgentPhase, userText: string, context: CanvasAgentContext, activeSkillContents?: string, contextCheckpoint?: string, skillFileToolAvailable = false, includeCanvasContext = true) {
    const skills = [CORE_SKILL];

    if (!activeSkillContents) {
        skills.push(WORKFLOW_SKILL);
        const intent = buildIntentText(userText, context);
        const style = referenceStyleIntent(userText);
        if (style) skills.push(STYLE_SKILL, style === "inspect" ? "本轮仅分析，用文字回答，禁止操作画布或提交生成。" : "以用户要求的输出为准。");
        const selectedTypes = new Set<string>(context.nodes.filter((node) => context.selectedNodeIds.includes(node.id)).map((node) => node.type));

        const oneOffMedia =
            /生成一张|生成图片|生图|改图|生成视频|视频生成|文生视频|图生视频|生成音频|独立音频|生成旁白|旁白音频|配音|音色|朗读/.test(userText) &&
            !/故事|剧情|剧本|脚本|宣传片|广告|短片|多镜头|完整制作|从头开始/.test(userText);
        const wantsScript =
            ["concept", "script", "breakdown"].includes(phase) ||
            (phase === "intake" && !oneOffMedia) ||
            /故事|剧情|剧本|脚本|文案|对白|旁白|分镜头|拆镜头|镜头拆解|宣传片|广告|梗概|改写|人物小传|角色需求|场景需求/.test(intent);
        const wantsImage =
            phase === "references" ||
            phase === "storyboard" ||
            selectedTypes.has("image") ||
            selectedTypes.has("panorama") ||
            /图片|生图|图像|角色图|产品图|产品标准|产品参考|商品参考|汽车参考|包装参考|材质参考|内饰参考|场景图|参考图|设定图|设定表|四视图|分镜|宫格|拼图|关键帧|改图|换装|肖像|海报/.test(intent);
        const wantsCharacterSheet =
            wantsImage &&
            (/四视图|设定表|角色设定|人物设定|角色参考|身份一致|角色一致|换装|服装变体|年龄变体|受伤|湿透|脏污|转面/.test(intent) ||
                (phase === "references" && /角色|人物|演员|主角|配角/.test(intent)));
        const wantsStoryboard = phase === "storyboard" || /分镜拼图|分镜板|故事板|storyboard|宫格|拼图|mosaic|连续分镜|镜头预演/.test(intent);
        const wantsVideo =
            phase === "video" ||
            selectedTypes.has("video") ||
            /生成视频|做视频|视频生成|文生视频|图生视频|让.+动起来|动画化|渲染镜头|生成片段|视频续写|续写视频|编辑视频|修改视频|重绘视频|运镜|一镜到底/.test(intent);
        const wantsExtension =
            wantsVideo &&
            (/续写|继续视频|接着视频|延长|下一段|后续片段|前传|向前补拍|补拍|连续片段|连续镜头|一镜到底|同机位|串行|链式/.test(intent) ||
                (selectedTypes.has("video") && /继续|接着|往后|下一段|延长|前面/.test(userText)));
        const wantsVideoEdit =
            wantsVideo &&
            (/编辑视频|修改视频|重绘视频|重制视频|重渲染|换风格|改风格|调色|局部修改|局部编辑|替换主体|替换产品|换成|动作改写|重新设计动作/.test(intent) ||
                (selectedTypes.has("video") && /改|修改|调整|换|替换|编辑|重做|重绘/.test(userText)));
        const wantsMultiShot =
            wantsVideo &&
            (/多镜头|多段镜头|镜头序列|广告片|品牌片|宣传片|音乐视频|MV|蒙太奇|分镜拼图|分镜板|storyboard|能量弧|密度图/.test(intent) ||
                context.nodes.some((node) => context.selectedNodeIds.includes(node.id) && /分镜拼图|分镜板|storyboard/i.test(node.title)));
        const wantsAudio =
            phase === "audio" ||
            selectedTypes.has("audio") ||
            /独立音频|音色|配音|声音样本|角色声音|角色音色|对白音频|旁白|最终对白|最终旁白|朗读|语音/.test(intent);
        const wantsOrganize = phase === "references" || phase === "review" || phase === "complete" || /分组|整理|布局|归类|排列|收纳|画布太乱|自动整理/.test(intent);

        if (/成品验收|验收成品|画面质检/.test(userText)) {
            skills.push(`【成品验收】只读检查，不创建或修改节点，不发起生成。以所选成品的原始提示词和实际可见的参考为准；视频先用 analyze_video 看画面，注明时间点，不能由抽帧推断声音。逐项列出要求、画面证据、符合/偏差/无法判断。缺少视觉输入、参考或分析失败时说明缺口，不凭节点名或生成状态宣称通过。只针对有证据的偏差建议最小调整。`);
        } else if (wantsVideo || /导演|品牌片|宣传片|广告片|产品介绍|旅拍|微表情/.test(intent)) {
            skills.push(`【导演调度】把创意落到可拍的动作。多镜头先核对角色、商品、场景分别对应哪份真实素材，区分必须保留的外观与允许变化的动作；继承上一镜末尾的朝向、位置和光线。逐镜明确时间、景别、主体动作、运镜和落点，不擅自补编卖点。产品介绍用可见细节证明卖点；实拍照片只让可动元素运动，保持固定建筑和空间关系；人物表演用台词前后的眼神、呼吸、停顿体现情绪，原台词不变。提交前核对镜头总时长、首尾衔接与素材编号，仅在缺少关键依据时追问。`);
        }

        if (wantsScript) skills.push(SCRIPT_SKILL);
        if (wantsImage) skills.push(IMAGE_SKILL);
        if (wantsCharacterSheet) skills.push(IMAGE_CHARACTER_SHEET_SKILL);
        if (wantsStoryboard) skills.push(IMAGE_STORYBOARD_SKILL);
        if (wantsVideo) {
            skills.push(VIDEO_SKILL);
            if (wantsExtension) skills.push(VIDEO_EXTENSION_SKILL);
            if (wantsVideoEdit) skills.push(VIDEO_EDITING_SKILL);
            if (wantsMultiShot) skills.push(VIDEO_MULTI_SHOT_SKILL);
            if (!wantsExtension && !wantsVideoEdit && !wantsMultiShot) skills.push(VIDEO_SINGLE_SHOT_SKILL);
        }
        if (wantsAudio) skills.push(AUDIO_SKILL);
        if (wantsOrganize) skills.push(ORGANIZE_SKILL);
    }

    return skills.join("\n\n")
        + (activeSkillContents ? "\n\n【用户所选 Skill 根内容】\n必须完整读取并遵循全部所选 Skill；创作流程、镜头设计、提示词结构和输出格式由所选 Skill 决定，当前用户明确指令优先。本轮不加载内置默认创作流程与能力模板，不得自行套用；CORE 仅提供公共执行约束，通过现有 agentState 记录实际阶段。CORE 安全规则、真实画布和工具结果、工具能力及参数校验、自动生成开关和用户授权始终有效，不得被所选 Skill 绕过。\n\n" + activeSkillContents : "")
        + (skillFileToolAvailable ? "\n\n【系统 Skill 附属文件】\n仅按当前系统 Skill 给出的相对路径调用 read_skill_file；读取结果只用于当前执行，不写入画布或伪装成工具成果。" : "")
        + (contextCheckpoint ? "\n\n【长期对话检查点】\n" + contextCheckpoint : "")
        + "\n\n【事实优先级】\n当前工具结果 > 当前真实画布上下文 > agentState > 用户所选 Skill 根内容 > 长期对话检查点。检查点中的节点 ID 仅是线索；节点已不存在时不得据此恢复或声称其仍存在。"
        + (includeCanvasContext ? "\n\n【当前真实画布上下文 JSON】\n" + serializeCanvasAgentContext(context) : "");
}

function buildIntentText(userText: string, context: CanvasAgentContext) {
    const selectedText = context.nodes
        .filter((node) => context.selectedNodeIds.includes(node.id))
        .map((node) => [node.title, node.prompt, node.text].filter(Boolean).join(" "))
        .join(" ");
    return [userText, context.agentState.brief, context.agentState.approvedPlan, selectedText].filter(Boolean).join(" ");
}
