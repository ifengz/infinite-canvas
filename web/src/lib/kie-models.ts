export const DESKTOP_LAYERS = "gemini-desktop-layers";

export const KIE_SEEDREAM_LAYER_DECOMPOSITION_MODEL = "seedream/5-pro-layer-decomposition";
export const KIE_SEEDREAM_LAYER_DECOMPOSITION_FLASH_MODEL = "seedream/5-flash-layer-decomposition";

// 超分走 Recraft（$0.0025/张，约 Topaz 的 1/20）；后端未透出放大倍数参数，倍数由模型决定
export const KIE_RECRAFT_UPSCALE_MODEL = "recraft/crisp-upscale";

export function isKIESeedreamLayerDecompositionModel(model?: string) {
    const value = model?.trim().toLowerCase() || "";
    return value === KIE_SEEDREAM_LAYER_DECOMPOSITION_MODEL || value === KIE_SEEDREAM_LAYER_DECOMPOSITION_FLASH_MODEL;
}

// Nano Banana 3 的拆层靠提示词触发，模型本身不区分，需要调用方显式传 layerDecomposition。判定与后端一致：包含 nano-banana-3 即可，兼容带供应商前缀的模型名
export function isNanoBanana3Model(model?: string) {
    return Boolean(model?.trim().toLowerCase().includes("nano-banana-3"));
}

// 拆层候选的统一判定：Nano Banana 3、Seedream 拆层版（Pro/Flash）、Qwen-Image-Layered。
// 后台「拆图层」下拉与用户侧选渠道共用这一处规则。
export function isLayerDecompositionModel(model?: string) {
    const value = model?.trim().toLowerCase() || "";
    return isNanoBanana3Model(value) || isKIESeedreamLayerDecompositionModel(value) || value.includes("layer-decomposition") || value.includes("layerize") || value.includes("qwen-image-layered");
}
