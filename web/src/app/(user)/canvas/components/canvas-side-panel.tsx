"use client";

import { promptThumbnail, retryImageWithProxy } from "@/services/image-storage";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { App, Empty, Input, Modal, Pagination, Select, Spin } from "antd";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, ChevronRight, Clapperboard, Compass, Eye, FileText, Group, Image as ImageIcon, Music2, Plus, Search, Settings2, Type, Video } from "lucide-react";
import { ArrowDownToLine, ChevronsDownUp, ChevronsUpDown, FolderOpen, FolderPlus, Images, Layers3, PanelLeftClose, Pin, PinOff, RotateCcw, SlidersHorizontal, Square, Star } from "lucide-react";
import { canvasWorks, rememberPrompt, WORK_PAGE_SIZE, workPage, workStatus } from "../utils/canvas-works";
import { useUserStore } from "@/stores/use-user-store";
import localforage from "localforage";

import { AssetFormModal } from "@/components/assets/asset-form-modal";
import { PromptDetailDialog } from "@/components/prompts/prompt-detail-dialog";
import { useCopyText } from "@/hooks/use-copy-text";
import { canvasThemes, type CanvasTheme } from "@/lib/canvas-theme";
import { cn } from "@/lib/utils";
import { fetchAssetLibrary, type AssetLibraryItem } from "@/services/api/assets";
import { fetchPrompts, type Prompt } from "@/services/api/prompts";
import { useAssetStore, type Asset } from "@/stores/use-asset-store";
import { useCreationTheme, useThemeStore } from "@/stores/use-theme-store";

import { CanvasNodeType, type CanvasNodeData } from "../types";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";
import { useImagePreview } from "../utils/use-image-preview";
import type { InsertAssetPayload } from "./asset-picker-modal";

export const CANVAS_ASSET_DRAG_TYPE = "application/x-infinite-canvas-asset";

const PANEL_MIN_WIDTH = 220;
const PANEL_MAX_WIDTH = 480;
const ASSET_PAGE_SIZE = 12;
const PROMPT_CACHE_TIME = 5 * 60 * 1000;

const tabs = {
    canvas: { label: "画布", title: "画布结构", Icon: Layers3 },
    works: { label: "作品", title: "画布作品", Icon: Images },
    assets: { label: "素材", title: "素材", Icon: FolderOpen },
    inspiration: { label: "灵感", title: "灵感", Icon: Compass },
    prompts: { label: "提示词", title: "提示词库", Icon: BookOpen },
};
type PanelTab = keyof typeof tabs;
const toolClass = "grid size-7 shrink-0 place-items-center rounded-md hover:bg-current/10";

type Props = {
    nodes: CanvasNodeData[];
    selectedNodeIds: Set<string>;
    open: boolean;
    onPin: (pinned: boolean) => void;
    onSave: (node: CanvasNodeData) => void;
    onRetry: (node: CanvasNodeData) => void;
    onStop: (nodeId: string) => void;
    onApplyPrompt: (node: CanvasNodeData, prompt: string) => boolean;
    width: number;
    onWidthChange: (width: number) => void;
    onFocusNode: (nodeId: string) => void;
    onAssetDragStart: (payload: InsertAssetPayload) => void;
    onAssetDragEnd: () => void;
    onInsertAsset: (payload: InsertAssetPayload) => void;
    onOpenInspiration: () => void;
    focusNodeSearchKey?: number;
};

const NODE_TYPE_ICON = {
    [CanvasNodeType.Image]: ImageIcon,
    [CanvasNodeType.Panorama]: ImageIcon,
    [CanvasNodeType.Video]: Video,
    [CanvasNodeType.Audio]: Music2,
    [CanvasNodeType.Text]: Type,
    [CanvasNodeType.Config]: Settings2,
    [CanvasNodeType.Director]: Clapperboard,
    [CanvasNodeType.Group]: Group,
};

const NODE_TYPE_LABEL = {
    [CanvasNodeType.Image]: "图片",
    [CanvasNodeType.Panorama]: "全景图",
    [CanvasNodeType.Video]: "视频",
    [CanvasNodeType.Audio]: "音频",
    [CanvasNodeType.Text]: "文本",
    [CanvasNodeType.Config]: "生成配置",
    [CanvasNodeType.Director]: "导演台",
    [CanvasNodeType.Group]: "组",
};

const NODE_FILTER_OPTIONS = [
    { label: "全部", value: "all" },
    { label: "图片", value: CanvasNodeType.Image },
    { label: "全景图", value: CanvasNodeType.Panorama },
    { label: "文本", value: CanvasNodeType.Text },
    { label: "配置", value: CanvasNodeType.Config },
    { label: "视频", value: CanvasNodeType.Video },
    { label: "音频", value: CanvasNodeType.Audio },
    { label: "导演台", value: CanvasNodeType.Director },
    { label: "组", value: CanvasNodeType.Group },
];

const ASSET_TYPE_OPTIONS = [
    { label: "全部", value: "" },
    { label: "文本", value: "text" },
    { label: "图片", value: "image" },
    { label: "视频", value: "video" },
    { label: "音频", value: "audio" },
];

const STATUS_COLOR: Record<string, string> = {
    success: "#22c55e",
    loading: "#f59e0b",
    error: "#ef4444",
};

// 页面传入的回调都是稳定引用，面板只在节点、选中或自身状态变化时重渲染。
export const CanvasSidePanel = memo(function CanvasSidePanel({ nodes, selectedNodeIds, open: pinned, onPin, width, onWidthChange, onFocusNode, onAssetDragStart, onAssetDragEnd, onInsertAsset, onOpenInspiration, onSave, onRetry, onStop, onApplyPrompt, focusNodeSearchKey }: Props) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [tab, setTab] = useState<PanelTab>("canvas");
    const [floating, setFloating] = useState(false);
    const [visited, setVisited] = useState<Partial<Record<PanelTab, boolean>>>({ canvas: pinned });
    const open = pinned || floating;
    const userId = useUserStore((state) => state.user?.id);
    const config = tab === "prompts" && selectedNodeIds.size === 1 ? nodes.find((node) => selectedNodeIds.has(node.id) && node.type === CanvasNodeType.Config) : undefined;
    const close = useCallback(() => {
        setFloating(false);
        onPin(false);
    }, [onPin]);
    useEffect(() => {
        if (!focusNodeSearchKey) return;
        setTab("canvas");
        setVisited((current) => (current.canvas ? current : { ...current, canvas: true }));
        const frame = requestAnimationFrame(() => requestAnimationFrame(() => {
            const input = document.getElementById("canvas-node-search-input");
            input?.focus();
            if (input instanceof HTMLInputElement) input.select();
        }));
        return () => cancelAnimationFrame(frame);
    }, [focusNodeSearchKey]);
    const focus = useCallback((id: string) => {
        onFocusNode(id);
        setFloating(false);
    }, [onFocusNode]);

    return (
        <CreationSidePanel tab={tab} open={open} pinned={pinned} width={width} onWidthChange={onWidthChange} onClose={close} nodeCount={nodes.length}
            onPin={(next) => { setFloating(!next); onPin(next); }}
            onSelect={(key) => {
                if (key === "inspiration") {
                    setFloating(false);
                    return onOpenInspiration();
                }
                setTab(key);
                setVisited((current) => ({ ...current, [key]: true }));
                setFloating(!pinned);
            }}>
            <div className="min-h-0 flex-1" hidden={tab !== "canvas"}>
                {(pinned || visited.canvas) && <CanvasNodesTab nodes={nodes} selectedNodeIds={selectedNodeIds} onFocusNode={focus} theme={theme} visible={open && tab === "canvas"} />}
            </div>
            <div className="min-h-0 flex-1" hidden={tab !== "works"}>
                {visited.works && <CanvasWorksTab nodes={nodes} selectedNodeIds={selectedNodeIds} onFocusNode={focus} theme={theme} onSave={onSave} onRetry={onRetry} onStop={onStop} />}
            </div>
            <div className="min-h-0 flex-1" hidden={tab !== "assets"}>
                {visited.assets && <CanvasAssetsTab theme={theme} onAssetDragStart={onAssetDragStart} onAssetDragEnd={onAssetDragEnd} />}
            </div>
            <div className="min-h-0 flex-1" hidden={tab !== "prompts"}>
                {visited.prompts && userId && <CanvasPromptsTab key={userId} userId={userId} theme={theme} onInsert={onInsertAsset} config={config} onApplyPrompt={onApplyPrompt} />}
            </div>
        </CreationSidePanel>
    );
});

type CreationSidePanelProps = Pick<Props, "open" | "width" | "onWidthChange" | "onPin"> & {
    tab: PanelTab;
    pinned: boolean;
    nodeCount?: number;
    workbench?: boolean;
    hideWorks?: boolean;
    onClose: () => void;
    onSelect: (key: PanelTab) => void;
    children: ReactNode;
};

export function CreationSidePanel({ tab, open, pinned, width, onWidthChange, onPin, onClose, onSelect, children, nodeCount, workbench, hideWorks }: CreationSidePanelProps) {
    const theme = useCreationTheme();
    const root = useRef<HTMLDivElement>(null);
    const titleFor = (key: PanelTab) => workbench && key === "works" ? "作品" : tabs[key].title;
    useEffect(() => {
        if (!open || pinned) return;
        const stage = root.current?.nextElementSibling;
        stage?.addEventListener("pointerdown", onClose);
        return () => stage?.removeEventListener("pointerdown", onClose);
    }, [open, pinned, onClose]);

    const startResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
        event.preventDefault();
        const startX = event.clientX;
        const startWidth = width;
        let frame = 0;
        const onMove = (moveEvent: PointerEvent) => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => onWidthChange(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, startWidth + moveEvent.clientX - startX))));
        };
        const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
        };
        window.addEventListener("pointercancel", onUp);
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
    };

    return (
        <div ref={root} className="relative z-[60] flex h-full shrink-0" style={{ color: theme.node.text }} data-canvas-no-zoom>
            <nav aria-label={workbench ? "创作工具" : "画布工具"} className="flex w-12 flex-col items-center gap-2 overflow-y-auto border-r py-2" style={{ background: theme.node.panel, borderColor: theme.toolbar.border }}>
                {(Object.keys(tabs) as PanelTab[]).map((key) => {
                    if (hideWorks && key === "works") return null;
                    const { label, Icon } = tabs[key];
                    const active = open && key === tab;
                    const className = "flex h-12 w-10 shrink-0 flex-col items-center justify-center gap-1 rounded-lg hover:bg-current/5";
                    const content = <><Icon className="size-[18px] shrink-0" strokeWidth={active ? 2 : 1.75} /><span className="text-xs leading-4 whitespace-nowrap">{label}</span></>;
                    if (workbench && (key === "canvas" || key === "inspiration")) {
                        return <a key={key} href={key === "canvas" ? "/canvas" : "/#gallery"} target="_blank" rel="noopener noreferrer" title={key === "canvas" ? "我的画布（新标签页）" : "灵感画廊（新标签页）"} className={className} style={{ color: theme.toolbar.item }}>{content}</a>;
                    }
                    return <button key={key} type="button" title={titleFor(key)} aria-haspopup={key === "inspiration" ? "dialog" : undefined} aria-expanded={key === "inspiration" ? undefined : active} className={className} style={{ background: active ? theme.toolbar.activeBg : undefined, color: active ? theme.toolbar.activeText : theme.toolbar.item }} onClick={() => active ? onClose() : onSelect(key)}>{content}</button>;
                })}
            </nav>
            <aside aria-label={titleFor(tab)} className={cn("h-full shrink-0 flex-col border-r", workbench && pinned ? "max-w-[calc(100vw-408px)]" : "max-w-[calc(100vw-48px)]", open ? "flex" : "hidden", pinned ? "relative" : "absolute left-full top-0 shadow-lg")} style={{ width, background: theme.node.panel, borderColor: theme.toolbar.border }}>
                <header className="flex h-12 shrink-0 items-center px-3">
                    <h2 className="mr-auto text-sm font-semibold">{titleFor(tab)}{tab === "canvas" && <span className="ml-2 text-xs font-normal text-muted-foreground">{nodeCount}</span>}</h2>
                    <button type="button" title={pinned ? "取消固定" : "固定面板"} aria-pressed={pinned} className={toolClass} onClick={() => onPin(!pinned)}>{pinned ? <PinOff size={15} /> : <Pin size={15} />}</button>
                    <button type="button" title="收起左侧面板" className={toolClass} onClick={onClose}><PanelLeftClose size={16} /></button>
                </header>
                {children}
                <button type="button" className="absolute inset-y-0 right-0 z-40 w-4 translate-x-1/2 touch-none cursor-col-resize" onPointerDown={startResize} aria-label="调整左侧面板宽度" />
            </aside>
        </div>
    );
}

const ROW_PITCH = 40;

type NodeTabProps = Pick<Props, "nodes" | "selectedNodeIds" | "onFocusNode"> & { theme: CanvasTheme };

function CanvasNodesTab({ nodes, selectedNodeIds, onFocusNode, theme, visible }: NodeTabProps & { visible: boolean }) {
    const projectId = useParams<{ id: string }>().id;
    const [keyword, setKeyword] = useState("");
    const [typeFilter, setTypeFilter] = useState<string>("all");
    const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
    const rowRefs = useRef<Record<string, HTMLButtonElement | null>>({});
    const registerRow = useCallback((nodeId: string, element: HTMLButtonElement | null) => {
        if (element) rowRefs.current[nodeId] = element;
        else delete rowRefs.current[nodeId];
    }, []);
    const listRef = useRef<HTMLDivElement>(null);
    const [visibleRange, setVisibleRange] = useState({ start: 0, end: 30 });
    const syncVisibleRange = useCallback(() => {
        const list = listRef.current;
        if (!list?.clientHeight) return;
        const start = Math.max(0, Math.floor(list.scrollTop / ROW_PITCH) - 6);
        const end = start + Math.ceil(list.clientHeight / ROW_PITCH) + 12;
        setVisibleRange((current) => (current.start === start && current.end === end ? current : { start, end }));
    }, []);
    const toggleGroup = useCallback((groupId: string) => {
        setCollapsedGroups((current) => (current.has(groupId) ? new Set([...current].filter((id) => id !== groupId)) : new Set(current).add(groupId)));
    }, []);

    const searching = Boolean(keyword.trim()) || typeFilter !== "all";
    const groups = useMemo(() => new Set(nodes.filter((node) => node.type === CanvasNodeType.Group).map((node) => node.id)), [nodes]);
    const filtered = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        return nodes.filter((node) => {
            if (typeFilter !== "all" && node.type !== typeFilter) return false;
            return !query || [node.title, NODE_TYPE_LABEL[node.type], node.type === CanvasNodeType.Text && node.metadata?.content, node.metadata?.composerContent ?? node.metadata?.prompt].some((value) => value && value.toLowerCase().includes(query));
        });
    }, [keyword, nodes, typeFilter]);
    const treeRows = useMemo(() => {
        const filteredIds = new Set(filtered.map((node) => node.id));
        const children = new Map<string, CanvasNodeData[]>();
        filtered.forEach((node) => {
            const groupId = node.metadata?.groupId;
            if (!groupId || !groups.has(groupId)) return;
            if (!children.has(groupId)) children.set(groupId, []);
            children.get(groupId)!.push(node);
        });
        return nodes.flatMap((node) => {
            if (node.metadata?.groupId && groups.has(node.metadata.groupId)) return [];
            if (node.type !== CanvasNodeType.Group) return filteredIds.has(node.id) ? [{ node, depth: 0, count: 0 }] : [];
            const groupChildren = children.get(node.id) || [];
            if (!filteredIds.has(node.id) && !groupChildren.length) return [];
            return [{ node, depth: 0, count: groupChildren.length }, ...(!searching && collapsedGroups.has(node.id) ? [] : groupChildren.map((child) => ({ node: child, depth: 1, count: 0 })))];
        });
    }, [collapsedGroups, filtered, nodes, groups, searching]);

    // 挂载时和行数变化后各取一次窗口：筛选后滚动位置会被浏览器收回到新高度内。
    useEffect(syncVisibleRange, [syncVisibleRange, treeRows]);
    useEffect(() => {
        if (!visible || !listRef.current) return;
        const observer = new ResizeObserver(syncVisibleRange);
        observer.observe(listRef.current);
        return () => observer.disconnect();
    }, [visible, syncVisibleRange]);

    const pendingSelection = useRef<string | undefined>(undefined);
    useEffect(() => {
        pendingSelection.current = Array.from(selectedNodeIds)[0];
    }, [selectedNodeIds]);
    useEffect(() => {
        const selectedId = pendingSelection.current;
        if (!selectedId || !visible) return;
        const group = nodes.find((node) => node.id === selectedId)?.metadata?.groupId;
        if (group && !searching && collapsedGroups.has(group)) {
            toggleGroup(group);
            return;
        }
        pendingSelection.current = undefined;
        const row = rowRefs.current[selectedId];
        if (row) return void row.scrollIntoView({ block: "nearest", behavior: "smooth" });
        // 选中的行还没挂载：先把列表滚到它附近，滚动时窗口会跟着更新。
        const index = treeRows.findIndex(({ node }) => node.id === selectedId);
        const list = listRef.current;
        if (index >= 0 && list) list.scrollTop = index * ROW_PITCH - (list.clientHeight - ROW_PITCH) / 2;
    }, [selectedNodeIds, visible, collapsedGroups, nodes, searching, toggleGroup, treeRows]);

    return (
        <div className="flex h-full flex-col">
            <div className="flex items-center gap-1 px-3 pb-2.5">
                <Input id="canvas-node-search-input" variant="filled" allowClear prefix={<Search size={14} />} placeholder="搜索节点" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
                <Select aria-label="节点类型" size="small" variant="borderless" className="shrink-0" popupMatchSelectWidth={false} value={typeFilter} onChange={setTypeFilter} options={NODE_FILTER_OPTIONS} />
                {!!groups.size && !searching && <button type="button" className={toolClass} title={collapsedGroups.size ? "展开全部" : "折叠全部"} onClick={() => setCollapsedGroups(collapsedGroups.size ? new Set() : groups)}>{collapsedGroups.size ? <ChevronsUpDown size={15} /> : <ChevronsDownUp size={15} />}</button>}
            </div>
            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" onScroll={syncVisibleRange}>
                {treeRows.length ? (
                    <div style={{ height: treeRows.length * ROW_PITCH }}>
                        <div style={{ transform: `translateY(${visibleRange.start * ROW_PITCH}px)` }}>
                            {/* 行是 memo 组件：节点或选中变化时只有受影响的行重渲染，素材多也不会整表重建。 */}
                            {treeRows.slice(visibleRange.start, visibleRange.end).map(({ node, depth, count }) => (
                                <NodeRow
                                    key={node.id}
                                    node={node}
                                    depth={depth}
                                    count={count}
                                    hasChildren={count > 0 && !searching}
                                    active={selectedNodeIds.has(node.id)}
                                    collapsed={collapsedGroups.has(node.id)}
                                    projectId={projectId}
                                    theme={theme}
                                    onFocusNode={onFocusNode}
                                    onToggleGroup={toggleGroup}
                                    registerRow={registerRow}
                                />
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="pt-16 text-center text-sm text-muted-foreground">{nodes.length ? "无匹配节点" : "画布暂无节点"}</div>
                )}
            </div>
        </div>
    );
}

const NodeRow = memo(function NodeRow({ node, depth, count, hasChildren, active, collapsed, projectId, theme, onFocusNode, onToggleGroup, registerRow }: { node: CanvasNodeData; depth: number; count: number; hasChildren: boolean; active: boolean; collapsed: boolean; projectId: string; theme: CanvasTheme; onFocusNode: (nodeId: string) => void; onToggleGroup: (groupId: string) => void; registerRow: (nodeId: string, element: HTMLButtonElement | null) => void }) {
    return (
        <div className={cn("relative flex items-center rounded-md hover:bg-current/5", depth && "ml-5")} style={{ height: ROW_PITCH, background: active ? theme.toolbar.activeBg : undefined }}>
            {depth ? <span className="absolute -left-2 h-full border-l" style={{ borderColor: theme.node.stroke }} /> : null}
            {node.type === CanvasNodeType.Group && hasChildren ? (
                <button type="button" onClick={() => onToggleGroup(node.id)} className="ml-1 grid size-6 shrink-0 place-items-center opacity-55 transition hover:opacity-100" aria-expanded={!collapsed} aria-label={`${collapsed ? "展开" : "折叠"}${node.title}`}>
                    <ChevronRight className={cn("size-3.5 transition-transform", !collapsed && "rotate-90")} />
                </button>
            ) : null}
            <button
                ref={(element) => registerRow(node.id, element)}
                type="button"
                onClick={() => onFocusNode(node.id)}
                aria-pressed={active}
                title={node.title || NODE_TYPE_LABEL[node.type]}
                className={cn("flex h-full min-w-0 flex-1 items-center gap-2 pr-2 text-left", !hasChildren && "pl-2")}
            >
                <NodeThumbnail node={node} projectId={projectId} />
                <span className="flex-1 truncate text-[13px] font-medium">{node.title || NODE_TYPE_LABEL[node.type]}</span>
                {count > 0 && <span className="text-xs opacity-60">{count}</span>}
                {node.metadata?.status && node.metadata.status !== "idle" ? <span className="size-1.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR[node.metadata.status] || "transparent" }} /> : null}
            </button>
        </div>
    );
});

/** 每个缩略图只订阅自己这张图的预览更新：一张图就绪不会让其他行重渲染。 */
const NodeThumbnail = memo(function NodeThumbnail({ node, projectId, large }: { node: CanvasNodeData; projectId: string; large?: boolean }) {
    const hasImage = isCanvasImageNodeType(node.type) && node.metadata?.content;
    const previewUrl = useImagePreview(`canvas-node:${projectId}:${node.id}`, hasImage ? `${node.metadata?.primaryImageId || ""}:${node.metadata?.imageTaskResultId || ""}:${node.metadata?.storageKey || node.metadata?.content}` : undefined);
    const Icon = NODE_TYPE_ICON[node.type] || FileText;
    return (
        <span className={cn("grid shrink-0 place-items-center overflow-hidden rounded-md", large ? "size-full" : "size-7")}>
            {hasImage ? (
                <img
                    src={previewUrl || node.metadata?.content}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover"
                />
            ) : (
                <Icon className="size-5 opacity-60" />
            )}
        </span>
    );
});

function CanvasWorksTab({ nodes, selectedNodeIds, onFocusNode, theme, onSave, onRetry, onStop }: NodeTabProps & Pick<Props, "onSave" | "onRetry" | "onStop">) {
    const { modal } = App.useApp();
    const projectId = useParams<{ id: string }>().id;
    const [type, setType] = useState("全部");
    const [status, setStatus] = useState("");
    const [preview, setPreview] = useState<string[]>([]);
    const [page, setPage] = useState(1);
    const works = useMemo(() => canvasWorks(nodes), [nodes]);
    const typed = works.filter((node) => type === "全部" || type === (isCanvasImageNodeType(node.type) ? "图片" : NODE_TYPE_LABEL[node.type]));
    const counts = new Map<string, number>();
    for (const node of typed) counts.set(workStatus(node), (counts.get(workStatus(node)) || 0) + 1);
    const items = typed.filter((node) => !status || workStatus(node) === status);
    const { current, sections } = workPage(items, page);
    const previewIds = new Set(preview);
    const shown = works.filter((node) => previewIds.has(node.id) && node.metadata?.content);
    const confirmRetry = (node: CanvasNodeData) => modal.confirm({
        title: `重新生成「${node.title}」？`, content: "将重新提交任务，可能产生费用。", okText: "重试", cancelText: "取消", onOk: () => onRetry(node),
    });
    return <div className="flex h-full flex-col gap-3 px-3 pb-3">
        <div className="flex justify-between">
            {["全部", "图片", "视频", "音频"].map((name) => <AssetSourceTab key={name} label={name} active={name === type} theme={theme} onClick={() => { setType(name); setStatus(""); setPage(1); }} />)}
        </div>
        <Select size="small" aria-label="作品状态" value={status} onChange={(value) => { setStatus(value); setPage(1); }} options={[
            { value: "", label: `全部状态 · ${typed.length}` },
            ...Array.from(new Set([...counts.keys(), ...(status ? [status] : [])]), (value) => ({ value, label: `${value} · ${counts.get(value) || 0}` })),
        ]} />
        <div key={type + status + current} className="min-h-0 flex-1 overflow-y-auto">
            {!items.length && <div className="pt-16 text-center text-sm opacity-60">{status ? "没有匹配的作品" : "暂无生成作品"}</div>}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-1.5">
                {sections.map(({ group, visible }) => {
                    const images = group.filter((node) => node.metadata?.content && isCanvasImageNodeType(node.type));
                    const batch = group[0].metadata?.batchRootId;
                    return <div key={batch || group[0].id} className={batch ? "col-span-full grid grid-cols-subgrid gap-1.5 pb-2" : "contents"}>
                        {batch && <div className="col-span-full flex items-center justify-between pt-1 text-xs"><span>批量生成 · {group.length}</span>{images.length > 1 && <button type="button" className="font-medium hover:underline" onClick={() => setPreview(images.map((node) => node.id))}>同批对比</button>}</div>}
                        {visible.map((node) => {
                            const state = workStatus(node);
                            return <div key={node.id} className="group relative min-w-0">
                                <button type="button" title={node.metadata?.errorDetails || node.title} aria-label={`定位 ${node.title}`} aria-pressed={selectedNodeIds.has(node.id)} className="block aspect-square w-full overflow-hidden rounded-md aria-pressed:-outline-offset-2 aria-pressed:outline-2" style={{ background: theme.node.fill }} onClick={() => onFocusNode(node.id)}>
                                    {node.type === CanvasNodeType.Video && node.metadata?.content ? <video className="size-full object-cover" src={node.metadata.content} muted preload="metadata" /> : <NodeThumbnail node={node} projectId={projectId} large />}
                                </button>
                                {state === "已完成" ? <div className="absolute right-1 bottom-1 flex rounded-md opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" style={{ background: theme.toolbar.panel }}>
                                    <button type="button" className={toolClass} title="预览作品" onClick={() => setPreview([node.id])}><Eye size={14} /></button>
                                    <button type="button" className={toolClass} title="加入我的素材" onClick={() => onSave(node)}><FolderPlus size={14} /></button>
                                </div> : <div className="absolute inset-x-0 bottom-0 flex h-7 items-center justify-center rounded-b-md text-xs" style={{ background: theme.toolbar.panel }}>
                                    {state}
                                    {state === "生成中" && node.metadata?.clientTaskId && <button type="button" title="停止生成" className={toolClass} onClick={() => onStop(node.id)}><Square size={12} /></button>}
                                    {(state === "失败" || state === "已停止") && <button type="button" title="重试生成" className={toolClass} onClick={() => confirmRetry(node)}><RotateCcw size={14} /></button>}
                                </div>}
                            </div>;
                        })}
                    </div>;
                })}
            </div>
        </div>
        {items.length > WORK_PAGE_SIZE && <Pagination simple size="small" current={current} pageSize={WORK_PAGE_SIZE} total={items.length} showSizeChanger={false} onChange={setPage} />}
        <Modal title={shown.length > 1 ? "同批对比" : "预览作品"} open={!!shown.length} onCancel={() => setPreview([])} width="80vw" footer={null} destroyOnHidden>
            <div className={cn("grid max-h-[75vh] gap-3 overflow-auto", shown.length > 1 && "sm:grid-cols-2")}>
                {shown.map((node) => <figure key={node.id} className="flex min-w-0 flex-col items-center justify-center gap-2">
                    {node.type === CanvasNodeType.Video ? <video src={node.metadata?.content} controls className="max-h-[64vh] max-w-full" /> : node.type === CanvasNodeType.Audio ? <audio src={node.metadata?.content} controls /> : <img loading="lazy" className="max-h-[64vh] object-contain" src={node.metadata?.content} alt={node.title} />}
                    <button type="button" className="max-w-full truncate text-xs hover:underline" onClick={() => { setPreview([]); onFocusNode(node.id); }}>定位 · {node.title}</button>
                </figure>)}
            </div>
        </Modal>
    </div>;
}

type AssetsTabProps = { theme: CanvasTheme } & (
    | { onPick: (payload: InsertAssetPayload) => void; onAssetDragStart?: never; onAssetDragEnd?: never }
    | (Pick<Props, "onAssetDragStart" | "onAssetDragEnd"> & { onPick?: never })
);

export const CanvasAssetsTab = memo(function CanvasAssetsTab(props: AssetsTabProps) {
    const { theme } = props;
    const [source, setSource] = useState<"mine" | "library">("mine");
    const [formOpen, setFormOpen] = useState(false);

    return (
        <div className="flex h-full flex-col">
            <div className="flex items-center gap-4 px-3 pb-2 pt-1">
                <AssetSourceTab label="我的素材" active={source === "mine"} theme={theme} onClick={() => setSource("mine")} />
                <AssetSourceTab label="素材库" active={source === "library"} theme={theme} onClick={() => setSource("library")} />
            </div>
            {source === "mine" ? (
                <MyAssetsTab {...props} onAdd={() => setFormOpen(true)} />
            ) : (
                <LibraryAssetsTab {...props} />
            )}
            <AssetFormModal open={formOpen} onClose={() => setFormOpen(false)} />
        </div>
    );
});

function AssetSourceTab({ label, active, theme, onClick }: { label: string; active: boolean; theme: CanvasTheme; onClick: () => void }) {
    return (
        <button type="button" onClick={onClick} className="relative pb-1 text-xs font-semibold transition-opacity" style={{ color: theme.node.text, opacity: active ? 1 : 0.45 }}>
            {label}
            {active ? <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full" style={{ background: theme.toolbar.activeText }} /> : null}
        </button>
    );
}

const initialFilters = { keyword: "", type: "", category: "", selectedTags: [] as string[] };

function AssetFilters({ categories, tags, onAdd, value, change }: { categories: string[]; tags: string[]; onAdd?: () => void; value: typeof initialFilters; change: (value: typeof initialFilters) => void }) {
    const [expanded, setExpanded] = useState(false);
    const count = Number(!!value.type) + Number(!!value.category) + value.selectedTags.length;
    return <div className="px-3 pb-2">
        <div className="flex items-center gap-1">
            <Input variant="filled" allowClear prefix={<Search size={14} />} placeholder="搜索素材" value={value.keyword} onChange={(event) => change({ ...value, keyword: event.target.value })} />
            <button type="button" className="flex items-center gap-1 p-1 text-xs" title="筛选素材" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><SlidersHorizontal size={15} />{count || null}</button>
            {onAdd && <button type="button" className={toolClass} title="添加素材" onClick={onAdd}><Plus size={17} /></button>}
        </div>
        {expanded && <div className="mt-2 grid grid-cols-2 gap-2">
            <Select size="small" aria-label="类型" value={value.type} onChange={(type) => change({ ...value, type })} options={ASSET_TYPE_OPTIONS} />
            <Select size="small" aria-label="分类" value={value.category} onChange={(category) => change({ ...value, category })} options={[{ label: "全部分类", value: "" }, ...categories.map((value) => ({ value }))]} />
            <Select className="col-span-2" mode="multiple" size="small" value={value.selectedTags} placeholder="全部标签" allowClear maxTagCount={1} onChange={(selectedTags) => change({ ...value, selectedTags })} options={tags.map((value) => ({ value }))} />
        </div>}
    </div>;
}

function MyAssetsTab({ onAdd, ...props }: AssetsTabProps & { onAdd: () => void }) {
    const assets = useAssetStore((state) => state.assets);
    const [filters, setFilters] = useState(initialFilters);
    const { keyword, type, category, selectedTags } = filters;
    const [page, setPage] = useState(1);
    const categories = useMemo(() => Array.from(new Set(assets.flatMap((asset) => asset.category ? [asset.category] : []))), [assets]);
    const tags = useMemo(() => Array.from(new Set(assets.flatMap((asset) => asset.tags || []))), [assets]);
    const filtered = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        return assets.filter((asset) => (!type || asset.kind === type) && (!category || asset.category === category) && (!selectedTags.length || selectedTags.some((tag) => asset.tags.includes(tag))) && (!query || [asset.title, asset.category || "", ...(asset.tags || [])].join(" ").toLowerCase().includes(query)));
    }, [assets, keyword, type, category, selectedTags]);
    const items = filtered.slice((page - 1) * ASSET_PAGE_SIZE, page * ASSET_PAGE_SIZE);

    useEffect(() => setPage((value) => Math.min(value, Math.max(1, Math.ceil(filtered.length / ASSET_PAGE_SIZE)))), [filtered.length]);
    return (
        <>
            <AssetFilters categories={categories} tags={tags} onAdd={onAdd} value={filters} change={(next) => { setFilters(next); setPage(1); }} />
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {filtered.length ? <div className="grid grid-cols-2 gap-2 px-1 pt-1">{items.map((asset) => <AssetDragCard key={asset.id} asset={asset} {...props} />)}</div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无素材" className="pt-16" />}
                {filtered.length > ASSET_PAGE_SIZE ? <Pagination className="!mt-3 flex justify-center" size="small" current={page} pageSize={ASSET_PAGE_SIZE} total={filtered.length} showSizeChanger={false} onChange={setPage} /> : null}
            </div>
        </>
    );
}

function LibraryAssetsTab(props: AssetsTabProps) {
    const [filters, setFilters] = useState(initialFilters);
    const { keyword, type, category, selectedTags } = filters;
    const [page, setPage] = useState(1);
    const query = useQuery({
        queryKey: ["canvas-side-library-assets", keyword, type, category, selectedTags, page],
        queryFn: () => fetchAssetLibrary({ keyword, type, category, tag: selectedTags, page, pageSize: ASSET_PAGE_SIZE }),
        retry: false,
    });
    const items = query.data?.items || [];
    const categories = query.data?.categories || [];
    const tags = query.data?.tags || [];

    return (
        <>
            <AssetFilters categories={categories} tags={tags} value={filters} change={(next) => { setFilters(next); setPage(1); }} />
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {query.isError ? <button type="button" onClick={() => void query.refetch()}>素材加载失败，重试</button> : query.isLoading ? <div className="flex justify-center pt-16"><Spin size="small" /></div> : items.length ? <div className="grid grid-cols-2 gap-2 px-1 pt-1">{items.map((asset) => <LibraryAssetDragCard key={asset.id} asset={asset} {...props} />)}</div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无素材" className="pt-16" />}
                {query.data?.total && query.data.total > ASSET_PAGE_SIZE ? <Pagination className="!mt-3 flex justify-center" size="small" current={page} pageSize={ASSET_PAGE_SIZE} total={query.data.total} showSizeChanger={false} onChange={setPage} /> : null}
            </div>
        </>
    );
}

function AssetDragCard({ asset, ...props }: AssetsTabProps & { asset: Asset }) {
    return <DraggableAssetCard {...props} title={asset.title} payload={assetPayload(asset)} kind={asset.kind} imageUrl={asset.kind === "text" ? asset.coverUrl : asset.kind === "image" ? asset.coverUrl || asset.data.dataUrl : asset.kind === "video" ? asset.coverUrl || asset.data.url : ""} text={asset.kind === "text" ? asset.data.content : ""} />;
}

function LibraryAssetDragCard({ asset, ...props }: AssetsTabProps & { asset: AssetLibraryItem }) {
    return <DraggableAssetCard {...props} title={asset.title} payload={libraryPayload(asset)} kind={asset.type} imageUrl={asset.coverUrl || asset.url} text={asset.content || asset.description} />;
}

function DraggableAssetCard({ theme, title, payload, kind, imageUrl, text, onPick, onAssetDragStart, onAssetDragEnd }: AssetsTabProps & { title: string; payload: InsertAssetPayload; kind: InsertAssetPayload["kind"]; imageUrl: string; text: string }) {
    const style = { borderColor: theme.node.stroke, background: theme.node.panel };
    const cardClass = "group relative aspect-square overflow-hidden rounded-xl border transition duration-200 hover:-translate-y-0.5 hover:shadow-lg";
    const preview = kind === "text" ? imageUrl ? <div className="flex size-full flex-col"><img loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(event) => retryImageWithProxy(event.currentTarget, imageUrl)} src={imageUrl} alt={title} className="h-1/2 w-full object-cover" /><div className="h-1/2 overflow-hidden whitespace-pre-wrap break-words p-2.5 text-[11px] leading-snug opacity-80">{text}</div></div> : <div className="size-full overflow-hidden whitespace-pre-wrap break-words p-2.5 text-[11px] leading-snug opacity-80">{text}</div> : kind === "audio" ? <span className="grid size-full place-items-center"><Music2 className="size-8 opacity-45" /></span> : imageUrl ? kind === "video" ? <video src={imageUrl + "#t=0.1"} muted playsInline preload="metadata" className="size-full object-cover transition duration-300 group-hover:scale-[1.04]" /> : <img loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(event) => retryImageWithProxy(event.currentTarget, imageUrl)} src={imageUrl} alt={title} className="size-full object-cover transition duration-300 group-hover:scale-[1.04]" /> : <span className="grid size-full place-items-center"><FileText className="size-8 opacity-45" /></span>;
    if (onPick) {
        return <button type="button" title={title} aria-label={`使用素材：${title}`} onClick={() => onPick(payload)} className={cn(cardClass, "w-full cursor-pointer text-left select-none [&>*]:pointer-events-none")} style={style}>{preview}</button>;
    }
    return (
        <div
            draggable
            title={title}
            onDragStart={(event) => {
                event.dataTransfer.setData(CANVAS_ASSET_DRAG_TYPE, "asset");
                event.dataTransfer.effectAllowed = "copy";
                onAssetDragStart(payload);
            }}
            onDragEnd={onAssetDragEnd}
            className={cn(cardClass, "cursor-grab active:cursor-grabbing")}
            style={style}
        >
            {preview}
        </div>
    );
}

function assetPayload(asset: Asset): InsertAssetPayload {
    if (asset.kind === "text") return { kind: "text", content: asset.data.content, title: asset.title, assetId: asset.id, source: "asset" };
    if (asset.kind === "image") return { kind: "image", dataUrl: asset.data.dataUrl, storageKey: asset.data.storageKey, title: asset.title, assetId: asset.id, width: asset.data.width, height: asset.data.height, bytes: asset.data.bytes, mimeType: asset.data.mimeType, source: "asset" };
    if (asset.kind === "video") return { kind: "video", url: asset.data.url, storageKey: asset.data.storageKey, title: asset.title, assetId: asset.id, width: asset.data.width, height: asset.data.height, bytes: asset.data.bytes, mimeType: asset.data.mimeType, source: "asset" };
    return { kind: "audio", url: asset.data.url, storageKey: asset.data.storageKey, title: asset.title, assetId: asset.id, bytes: asset.data.bytes, mimeType: asset.data.mimeType, durationMs: asset.data.durationMs, source: "asset" };
}

function libraryPayload(asset: AssetLibraryItem): InsertAssetPayload {
    if (asset.type === "text") return { kind: "text", content: asset.content, title: asset.title, assetId: asset.id, source: "library" };
    if (asset.type === "image") return { kind: "image", dataUrl: asset.url, title: asset.title, assetId: asset.id, source: "library" };
    if (asset.type === "video") return { kind: "video", url: asset.url, title: asset.title, assetId: asset.id, source: "library" };
    return { kind: "audio", url: asset.url, title: asset.title, assetId: asset.id, source: "library" };
}

type PromptShelf = { favorites: Prompt[]; recent: Prompt[] };
const emptyShelf: PromptShelf = { favorites: [], recent: [] };

const promptSections: Record<string, Record<string, string[]>> = {
    商品上架: {
        商品白底主图: ["Amazon 主图"],
        卖点与尺寸副图: ["Amazon 副图"],
        "A+ 详情页": ["Amazon A+"],
        商品使用场景: ["产品场景图"],
        商品静物摄影: ["高端产品摄影"],
        商品展示视频: ["产品视频"],
    },
    营销推广: {
        独立站首页横幅: ["独立站 Banner"],
        社媒广告图: ["社媒广告"],
        产品宣传海报: ["图像模板 - 产品海报", "product_poster"],
        海报与排版: ["poster", "poster design", "海报设计", "品牌海报设计"],
        社交平台配图: ["社交媒体帖子", "图像模板 - 社交媒体海报", "social media", "social_poster", "social media mockup"],
        视频封面: ["youtube 缩略图"],
        品牌标志: ["logo设计", "logo"],
        视频广告: ["视频模板 - 广告"],
    },
    视觉创意: {
        人像与头像: ["人像", "portrait", "头像", "角色肖像"],
        摄影与写真: ["摄影", "photography", "真实摄影"],
        图解与信息图: ["infographic", "信息图", "信息图设计", "教育视觉图", "infographics education"],
        插画与漫画: ["插画", "illustration", "动漫", "漫画", "anime_illustration"],
        网页与应用界面: ["ui", "ui与界面", "ui 界面复刻"],
        修图与风格转换: ["图片编辑", "image editing", "style transfer"],
        短视频与分镜: ["故事板", "视频模板 - 短视频", "视频模板 - 电影叙事"],
    },
};

function promptSignal(signal: AbortSignal) {
    return AbortSignal.any([signal, AbortSignal.timeout(15000)]);
}

function promptFailure(error: Error | null) {
    return error?.name === "TimeoutError" ? "加载超时，点击重试" : "加载失败，点击重试";
}

type PromptsTabProps = { userId: string; theme: CanvasTheme } & (
    | { onPick: (prompt: string) => void; onInsert?: never; config?: never; onApplyPrompt?: never }
    | { onPick?: never; onInsert: (payload: InsertAssetPayload) => void; config?: CanvasNodeData; onApplyPrompt: Props["onApplyPrompt"] }
);

export const CanvasPromptsTab = memo(function CanvasPromptsTab({ userId, theme, onPick, onInsert, config, onApplyPrompt }: PromptsTabProps) {
    const { modal, message } = App.useApp();
    const [view, setView] = useState("全部");
    const key = `canvas-prompt-shelf:${userId}`;
    const client = useQueryClient();
    const shelf = useQuery({ queryKey: [key], queryFn: async () => (await localforage.getItem<PromptShelf>(key)) ?? emptyShelf, retry: false });
    const { mutate: update } = useMutation({
        scope: { id: key },
        mutationFn: async ({ item, favorite }: { item: Prompt; favorite?: boolean }) => {
            const current = await localforage.getItem<PromptShelf>(key) ?? emptyShelf;
            const next = favorite === undefined ? { ...current, recent: rememberPrompt(current.recent, item).slice(0, 20) }
                : { ...current, favorites: favorite ? rememberPrompt(current.favorites, item) : current.favorites.filter((entry) => entry.id !== item.id) };
            return localforage.setItem(key, next);
        },
        onSuccess: (next) => { client.setQueryData([key], next); },
        onError: () => { message.error("未能保存本机提示词记录"); },
    });
    const copyText = useCopyText();
    const [keyword, setKeyword] = useState("");
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const [search, setSearch] = useState("");
    useEffect(() => {
        const timer = setTimeout(() => {
            setSearch(keyword.trim());
            setExpanded((current) => current["搜索结果"] ? current : { ...current, 搜索结果: true });
        }, 250);
        return () => clearTimeout(timer);
    }, [keyword]);
    const [detail, setDetail] = useState<Prompt | null>(null);
    const catalog = useQuery({
        queryKey: ["canvas-side-prompt-tags"],
        queryFn: ({ signal }) => fetchPrompts({ page: 1, pageSize: 1, signal: promptSignal(signal) }),
        staleTime: PROMPT_CACHE_TIME,
        retry: false,
    });
    const local = view === "全部" ? undefined : (view === "收藏" ? shelf.data?.favorites : shelf.data?.recent)?.filter((item) => `${item.title} ${item.prompt}`.toLowerCase().includes(keyword.trim().toLowerCase()));
    const toggle = useCallback((label: string) => setExpanded((current) => ({ ...current, [label]: !current[label] })), []);
    const listKey = search ? "搜索结果" : "浏览全部";
    const apply = useCallback((item: Prompt) => {
        if (!config || !onApplyPrompt) return;
        const original = config.metadata?.composerContent ?? config.metadata?.prompt;
        const submit = () => {
            if (!onApplyPrompt(config, item.prompt)) return;
            update({ item });
            message.success("已应用到生成配置");
        };
        if (!original || original === item.prompt) return submit();
        modal.confirm({ title: `替换「${config.title}」的提示词？`, content: "将替换已有内容，包括其中的引用标记。不会启动生成。", okText: "替换", cancelText: "取消", onOk: submit });
    }, [config, message, modal, onApplyPrompt, update]);
    const favorites = useMemo(() => shelf.data && new Set(shelf.data.favorites.map((item) => item.id)), [shelf.data]);
    const row = useCallback((item: Prompt) => {
        const favorite = favorites?.has(item.id);
        return <PromptRow key={item.id} item={item} theme={theme} favorite={favorite} onFavorite={() => update({ item, favorite: !favorite })} onApply={config ? () => apply(item) : undefined} onView={() => setDetail(item)} insertTitle={onPick ? "使用此提示词" : "插入文本节点"} onInsert={() => {
            if (onPick) onPick(item.prompt);
            else onInsert({ kind: "text", content: item.prompt, title: item.title });
            update({ item });
        }} />;
    }, [apply, config, favorites, onInsert, onPick, theme, update]);

    return (
        <div className="flex h-full flex-col">
            <div className="flex gap-4 px-3 pb-2">
                {["全部", "收藏", "最近使用"].map((name) => <AssetSourceTab key={name} label={name} active={name === view} theme={theme} onClick={() => setView(name)} />)}
            </div>
            <div className="px-3 pb-2.5 pt-1">
                <Input variant="filled" allowClear prefix={<Search size={14} />} placeholder="搜索提示词" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {shelf.isError && <button type="button" className="p-2 text-xs" onClick={() => void shelf.refetch()}>本机记录读取失败，重试</button>}
                {view !== "全部" ? (shelf.isLoading ? <Spin size="small" /> : local?.length ? local.map(row) : shelf.isSuccess && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无提示词" />) : catalog.isError ? (
                    <button type="button" className="w-full py-8 text-xs" onClick={() => void catalog.refetch()}>{promptFailure(catalog.error)}</button>
                ) : catalog.isLoading || keyword.trim() !== search ? <div className="flex justify-center pt-16"><Spin size="small" /></div> : !catalog.data?.total ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无提示词" /> : (
                    <div style={{ backgroundColor: theme.node.panel }}>
                        {Object.entries(promptSections).map(([section, topics]) => {
                            const folders = Object.entries(topics).filter(([label, tags]) =>
                                tags.some((tag) => catalog.data.tags.includes(tag)) &&
                                [label, section, ...tags].some((text) => text.toLowerCase().includes(search.toLowerCase())));
                            if (!folders.length) return null;
                            return <section key={section} className="bg-inherit">
                                <h3 className="m-0 px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground only:hidden">{section}</h3>
                                {folders.map(([label, tags]) => <PromptGroup key={label} label={label} tags={tags} open={Boolean(expanded[label])} onToggle={toggle} row={row} />)}
                            </section>;
                        })}
                        <PromptGroup label={listKey} keyword={search} open={Boolean(expanded[listKey])} onToggle={toggle} row={row} />
                    </div>
                )}
            </div>
            <PromptDetailDialog prompt={detail} onClose={() => setDetail(null)} onCopy={(prompt) => copyText(prompt, "已复制提示词")} />
        </div>
    );
});

const PromptGroup = memo(function PromptGroup({ label, tags = [], keyword = "", open, onToggle, row }: { label: string; tags?: string[]; keyword?: string; open: boolean; onToggle: (label: string) => void; row: (item: Prompt) => React.ReactNode }) {
    const query = useInfiniteQuery({
        queryKey: ["canvas-side-prompt-topic", tags, keyword],
        initialPageParam: 1,
        queryFn: ({ pageParam, signal }) => fetchPrompts({ tag: tags, keyword, page: pageParam, pageSize: 24, signal: promptSignal(signal) }),
        getNextPageParam: (last, pages) => last.items.length && pages.length * 24 < last.total ? pages.length + 1 : undefined,
        enabled: open,
        staleTime: PROMPT_CACHE_TIME,
        gcTime: PROMPT_CACHE_TIME,
        retry: false,
    });
    const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) || [], [query.data]);
    if (query.isSuccess && query.data.pages[0].total === 0 && !items.length) {
        return keyword ? <div className="hidden py-4 text-center text-xs opacity-60 only:block">未找到相关提示词</div> : null;
    }
    return (
        <div className="bg-inherit">
            <button type="button" title={label} aria-expanded={open} onClick={() => onToggle(label)} className="sticky top-0 z-10 flex w-full items-center gap-1.5 bg-inherit px-1.5 py-2.5 text-left text-xs font-semibold text-current/75 hover:text-inherit">
                <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
                <FolderOpen className="size-3.5" />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {query.data && <span className="opacity-50">{query.data.pages[0].total}</span>}
            </button>
            {open ? (
                <div className="space-y-1.5 px-1 pb-2 pt-1">
                    {query.isLoading ? <div className="flex justify-center py-6"><Spin size="small" /></div> : query.isError && !items.length ? (
                        <button type="button" onClick={() => void query.refetch()} className="block w-full py-4 text-center text-xs opacity-80 transition hover:opacity-100">
                            {promptFailure(query.error)}
                        </button>
                    ) : items.length ? (
                        <>
                            {items.map(row)}
                            {query.hasNextPage ? <button type="button" className="w-full py-2 text-xs" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchNextPageError ? promptFailure(query.error) : query.isFetchingNextPage ? "加载中…" : "加载更多"}</button> : null}
                        </>
                    ) : (
                        <div className="py-4 text-center text-xs opacity-60">{keyword ? "未找到相关提示词" : "暂无提示词"}</div>
                    )}
                </div>
            ) : null}
        </div>
    );
});

function PromptRow({ item, theme, onView, onInsert, insertTitle, onFavorite, favorite, onApply }: { item: Prompt; theme: CanvasTheme; onView: () => void; onInsert: () => void; insertTitle: string; onFavorite: () => void; favorite?: boolean; onApply?: () => void }) {
    const material = item.category === "电商创意库" && item.tags.find((tag) => tag === "通用" || item.title.endsWith(` · ${tag}`));
    const title = material && material !== "通用" ? item.title.slice(0, -` · ${material}`.length) : item.title;
    const thumbnail = item.coverUrl && promptThumbnail(item.coverUrl, 128);
    return (
        <div className="group relative flex items-center gap-2.5 rounded-lg px-2 py-2 transition hover:bg-black/5 dark:hover:bg-white/5">
            {thumbnail ? <img decoding="async" referrerPolicy="no-referrer" onError={(event) => retryImageWithProxy(event.currentTarget, item.coverUrl)} src={thumbnail} alt="" className="size-10 shrink-0 rounded-md object-cover" loading={thumbnail === item.coverUrl ? "lazy" : "eager"} /> : <span className="grid size-10 shrink-0 place-items-center rounded-md" style={{ background: theme.node.panel }}><FileText className="size-4 opacity-50" /></span>}
            <button type="button" title="查看详情" onClick={onView} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-medium leading-snug">{title}</span>
                <span className="mt-0.5 block truncate text-xs leading-snug opacity-65" title={item.category}>{material || item.prompt}</span>
            </button>
            <div className="flex shrink-0 flex-col items-center gap-0.5">
                <button type="button" disabled={favorite === undefined} onClick={onFavorite} className={toolClass} title={favorite ? "取消收藏" : "收藏提示词"} aria-pressed={favorite}><Star size={14} fill={favorite ? "currentColor" : "none"} /></button>
                <button type="button" onClick={onInsert} className={toolClass} title={insertTitle}><Plus size={15} /></button>
            </div>
            {onApply && <button type="button" onClick={onApply} className={toolClass} title="应用到选中的生成配置"><ArrowDownToLine size={16} /></button>}
        </div>
    );
}
