"use client";

import dynamic from "next/dynamic";

export default dynamic(() => import("./canvas-client-page"), {
    ssr: false,
    loading: () => <div role="status" className="grid h-full place-items-center text-sm text-muted-foreground">正在打开画布…</div>,
});
