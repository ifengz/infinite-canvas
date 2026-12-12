import { useSyncExternalStore } from "react";

import { previewUrlFor, subscribeImagePreviews } from "@/services/image-storage";

/** 只在这张图自己的预览就绪或变化时重渲染；订阅全局版本号会让一次预览更新重渲染所有订阅者。 */
export function useImagePreview(key: string, source?: string) {
    return useSyncExternalStore(subscribeImagePreviews, () => (source ? previewUrlFor(key, source) : undefined), () => undefined);
}
