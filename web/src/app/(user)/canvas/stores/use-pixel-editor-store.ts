import { create } from "zustand";

export type PixelEditorImage = { id: string; title: string; dataUrl: string; width?: number; height?: number };

type PixelEditorState = {
    open: boolean;
    images: PixelEditorImage[];
    initHook: (() => void) | null;
    setInitHook: (hook: (() => void) | null) => void;
    openWith: (images: PixelEditorImage[]) => void;
    prewarm: (images: PixelEditorImage[]) => void;
    openIfReady: (images: PixelEditorImage[]) => void;
    setOpen: (open: boolean) => void;
    close: () => void;
};

const sameImages = (a: PixelEditorImage[], b: PixelEditorImage[]) =>
    a.length === b.length && a.every((item, i) => item.id === b[i].id && item.dataUrl === b[i].dataUrl);

// 像素编辑弹窗的开关与编辑目标放在独立 store：开关弹窗只通知弹窗订阅者，
// 不触发巨型 canvas-client-page 重渲染（后者上千节点，一次重渲染约 400ms）。
export const usePixelEditorStore = create<PixelEditorState>((set, get) => {
    // open 变 true 时同步跑 init（省去 useEffect 的一帧往返）；React 会在同一批次内提交。
    const openAndInit = (patch: Partial<PixelEditorState>) => {
        set({ ...patch, open: true } as Partial<PixelEditorState>);
        get().initHook?.();
    };
    return {
        open: false,
        images: [],
        initHook: null,
        setInitHook: (hook) => set({ initHook: hook }),
        openWith: (images) => openAndInit({ images }),
        prewarm: (images) => set((state) => (sameImages(state.images, images) ? state : { images })),
        // hover 已预热好相同 images 时只切 open，避免 images 数组变更触发 Dialog 重渲染。
        openIfReady: (images) => openAndInit(sameImages(get().images, images) ? {} : { images }),
        setOpen: (open) => set({ open }),
        close: () => set({ open: false, images: [] }),
    };
});
