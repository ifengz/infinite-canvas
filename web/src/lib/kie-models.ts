export const KIE_SEEDREAM_LAYER_DECOMPOSITION_MODEL = "seedream/5-pro-layer-decomposition";

// 超分走 Recraft（$0.0025/张，约 Topaz 的 1/20）；后端未透出放大倍数参数，倍数由模型决定
export const KIE_RECRAFT_UPSCALE_MODEL = "recraft/crisp-upscale";

export function isKIESeedreamLayerDecompositionModel(model?: string) {
    return model?.trim().toLowerCase() === KIE_SEEDREAM_LAYER_DECOMPOSITION_MODEL;
}
