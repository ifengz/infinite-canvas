export const KIE_SEEDREAM_LAYER_DECOMPOSITION_MODEL = "seedream/5-pro-layer-decomposition";

// 超分只走 Topaz；后端未透出 upscale_factor，固定 2 倍（要 4 倍需把该参数接到请求体）
export const KIE_TOPAZ_UPSCALE_MODEL = "topaz/image-upscale";

export function isKIESeedreamLayerDecompositionModel(model?: string) {
    return model?.trim().toLowerCase() === KIE_SEEDREAM_LAYER_DECOMPOSITION_MODEL;
}
