import { Clapperboard, FileText, GalleryVerticalEnd, ImagePlus, Images, Maximize2, Video } from "lucide-react";

const tools = [
    {
        slug: "canvas",
        label: "我的画布",
        icon: Maximize2,
    },
    {
        slug: "image",
        label: "生图工作台",
        icon: ImagePlus,
    },
    {
        slug: "video",
        label: "视频创作台",
        icon: Video,
    },
    {
        slug: "3d",
        label: "AI 导演台",
        icon: Clapperboard,
    },
    {
        slug: "gallery",
        label: "灵感画廊",
        icon: GalleryVerticalEnd,
    },
    {
        slug: "prompts",
        label: "提示词库",
        icon: FileText,
    },
    {
        slug: "assets",
        label: "我的素材",
        icon: Images,
    },
] as const;

export const navigationTools = tools.filter(tool => tool.slug !== "3d" || process.env.NODE_ENV === "development");
export type NavigationToolSlug = (typeof navigationTools)[number]["slug"];

export function navigationHref(slug: NavigationToolSlug) {
    return slug === "gallery" || slug === "prompts" ? `/#${slug}` : `/${slug}`;
}
