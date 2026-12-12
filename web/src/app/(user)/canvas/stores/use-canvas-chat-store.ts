import { create } from "zustand";

import type { CanvasAssistantSession } from "../types";

type CanvasChatStore = {
    /** 助手会话。流式输出时每个片段都在变，放进页面 state 会让整个画布跟着重渲染，所以只有助手面板订阅这里。 */
    sessions: CanvasAssistantSession[];
    setSessions: (sessions: CanvasAssistantSession[] | ((previous: CanvasAssistantSession[]) => CanvasAssistantSession[])) => void;
};

export const useCanvasChatStore = create<CanvasChatStore>((set) => ({
    sessions: [],
    setSessions: (sessions) => set((state) => ({ sessions: typeof sessions === "function" ? sessions(state.sessions) : sessions })),
}));
