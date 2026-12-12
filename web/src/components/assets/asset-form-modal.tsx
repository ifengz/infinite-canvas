"use client";

import { ChevronDown, Upload } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { App, AutoComplete, Button, Form, Input, Modal, Select, Space, Tag, Typography } from "antd";

import { editedAssetOrigin, formatBytes, readFileAsDataUrl } from "@/lib/image-utils";
import { uploadAssetMediaFile } from "@/services/file-storage";
import { uploadImage } from "@/services/image-storage";
import { useAssetStore, type Asset, type AssetKind, type AudioAsset, type ImageAsset, type VideoAsset } from "@/stores/use-asset-store";

type AssetFormValues = {
    kind: AssetKind;
    title: string;
    coverUrl: string;
    tags: string[];
    category?: string;
    source?: string;
    content?: string;
};

type ImageDraft = ImageAsset["data"] | null;
type MediaDraft = VideoAsset["data"] | AudioAsset["data"] | null;

type AssetFormModalProps = {
    open: boolean;
    asset?: Asset | null;
    onClose: () => void;
};

export function AssetFormModal({ open, asset = null, onClose }: AssetFormModalProps) {
    const { message } = App.useApp();
    const [form] = Form.useForm<AssetFormValues>();
    const coverInputRef = useRef<HTMLInputElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const mediaInputRef = useRef<HTMLInputElement>(null);
    const assets = useAssetStore((state) => state.assets);
    const addAsset = useAssetStore((state) => state.addAsset);
    const updateAsset = useAssetStore((state) => state.updateAsset);
    const [formKind, setFormKind] = useState<AssetKind>("text");
    const [imageDraft, setImageDraft] = useState<ImageDraft>(null);
    const [mediaDraft, setMediaDraft] = useState<MediaDraft>(null);
    const [saving, setSaving] = useState(false);
    const [uploading, setUploading] = useState(false);
    const coverUrl = Form.useWatch("coverUrl", form) || "";
    const title = Form.useWatch("title", form) || "";
    const tags = Form.useWatch("tags", form) || [];
    const content = Form.useWatch("content", form) || "";

    useLayoutEffect(() => {
        if (!open) return;
        setFormKind(asset?.kind || "text");
        setImageDraft(asset?.kind === "image" ? asset.data : null);
        setMediaDraft(asset?.kind === "video" || asset?.kind === "audio" ? asset.data : null);
        form.setFieldsValue(asset ? {
            kind: asset.kind,
            title: asset.title,
            coverUrl: asset.coverUrl,
            tags: asset.tags || [],
            category: asset.category,
            source: asset.source,
            content: asset.kind === "text" ? asset.data.content : asset.kind === "image" ? asset.data.dataUrl : asset.data.url,
        } : { kind: "text", title: "", coverUrl: "", tags: [], category: "", source: "手动添加", content: "" });
    }, [asset, form, open]);

    const saveAsset = async () => {
        const values = await form.validateFields();
        const base = {
            title: values.title.trim(),
            coverUrl: values.coverUrl?.trim() || (values.kind === "image" && imageDraft ? imageDraft.dataUrl : ""),
            tags: values.tags || [],
            category: values.category?.trim(),
            ...editedAssetOrigin(asset, values, imageDraft),
        };

        let nextAsset: Omit<Asset, "id" | "createdAt" | "updatedAt">;
        if (values.kind === "text") {
            nextAsset = { ...base, kind: "text", data: { content: (values.content || "").trim() } };
        } else if (values.kind === "image") {
            const url = (values.content || "").trim();
            if (!imageDraft && !url) {
                message.error("请选择图片文件或填写图片 URL");
                return;
            }
            let data = imageDraft;
            if (!data) {
                const image = new Image();
                image.src = url;
                try {
                    await image.decode();
                } catch {
                    message.error("无法加载图片，请检查图片 URL");
                    return;
                }
                const blob = await fetch(url).then((response) => response.ok ? response.blob() : null).catch(() => null);
                data = { dataUrl: url, width: image.naturalWidth, height: image.naturalHeight, bytes: blob?.size || 0, mimeType: blob?.type || "image/*" };
            }
            nextAsset = { ...base, coverUrl: base.coverUrl || data.dataUrl, kind: "image", data };
        } else if (values.kind === "video") {
            const url = (values.content || "").trim();
            if (!mediaDraft && !url) {
                message.error("请选择视频文件或填写视频 URL");
                return;
            }
            const data = (mediaDraft as VideoAsset["data"] | null) || { url, width: 0, height: 0, bytes: 0, mimeType: "video/mp4" };
            nextAsset = { ...base, kind: "video", data };
        } else {
            const url = (values.content || "").trim();
            if (!mediaDraft && !url) {
                message.error("请选择音频文件或填写音频 URL");
                return;
            }
            const data = (mediaDraft as AudioAsset["data"] | null) || { url, mimeType: "audio/mpeg" };
            nextAsset = { ...base, kind: "audio", data };
        }

        if (asset) await updateAsset(asset.id, nextAsset);
        else addAsset(nextAsset);
        message.success(asset ? "素材已更新" : "素材已保存");
        onClose();
    };

    const readCoverFile = async (file?: File) => {
        if (!file) return;
        const dataUrl = await readFileAsDataUrl(file);
        form.setFieldValue("coverUrl", dataUrl);
    };

    const changeImage = (url: string, draft: ImageDraft) => {
        const cover = form.getFieldValue("coverUrl");
        if (!cover || cover === content || (imageDraft?.storageKey && !imageDraft.dataUrl && cover === asset?.coverUrl)) form.setFieldValue("coverUrl", url);
        setImageDraft(draft);
        form.setFieldValue("content", url);
    };

    const readImageFile = async (file?: File) => {
        if (!file || !file.type.startsWith("image/")) return;
        setUploading(true);
        try {
            const image = await uploadImage(file);
            changeImage(image.url, { dataUrl: image.url, storageKey: image.storageKey, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType });
            if (!form.getFieldValue("title")) form.setFieldValue("title", file.name);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "图片上传失败");
        } finally {
            setUploading(false);
        }
    };

    const readMediaFile = async (file?: File) => {
        if (!file) return;
        if (formKind === "video" && !file.type.startsWith("video/")) return;
        if (formKind === "audio" && !file.type.startsWith("audio/") && !/\.(mp3|wav)$/i.test(file.name)) return;
        const media = await uploadAssetMediaFile(file, formKind === "audio" ? "asset-audio" : "asset-video");
        const draft = formKind === "audio" ? { url: media.url, storageKey: media.storageKey, bytes: media.bytes, mimeType: media.mimeType } : { url: media.url, storageKey: media.storageKey, width: media.width || 0, height: media.height || 0, bytes: media.bytes, mimeType: media.mimeType };
        setMediaDraft(draft);
        form.setFieldValue("content", media.url);
        if (!form.getFieldValue("title")) form.setFieldValue("title", file.name);
    };

    return (
            <Modal title={asset ? "编辑素材" : "新增素材"} open={open} width={980} onCancel={() => { if (!saving && !uploading) onClose(); }} confirmLoading={saving} okButtonProps={{ disabled: uploading }} onOk={async () => {
                setSaving(true);
                try {
                    await saveAsset();
                } catch (error) {
                    if (error instanceof Error) message.error(error.message || "素材保存失败");
                    else if (!error || typeof error !== "object" || !("errorFields" in error)) message.error("素材保存失败");
                } finally {
                    setSaving(false);
                }
            }} okText="保存" cancelText="取消" destroyOnHidden>
                <div className="grid gap-6 pt-1 lg:grid-cols-[minmax(0,1fr)_320px]">
                    <Form form={form} layout="vertical" disabled={saving || uploading} requiredMark={false} initialValues={{ kind: "text", tags: [] }}>
                        <Form.Item name="kind" label="类型">
                            <Select
                                options={[
                                    { label: "文本", value: "text" },
                                    { label: "图片", value: "image" },
                                    { label: "视频", value: "video" },
                                    { label: "音频", value: "audio" },
                                ]}
                                onChange={(value) => {
                                    setFormKind(value);
                                    setImageDraft(null);
                                    setMediaDraft(null);
                                    form.setFieldValue("content", "");
                                }}
                            />
                        </Form.Item>
                        <Form.Item name="title" label="标题" rules={[{ required: true, message: "请输入标题" }]}>
                            <Input size="large" placeholder="给素材起一个容易检索的名字" />
                        </Form.Item>
                        <Form.Item label="封面 URL">
                            <Space.Compact className="w-full">
                                <Form.Item name="coverUrl" noStyle><Input placeholder="可粘贴图片 URL，也可以上传本地封面" /></Form.Item>
                                <Button icon={<Upload className="size-3.5" />} onClick={() => coverInputRef.current?.click()}>
                                    上传
                                </Button>
                            </Space.Compact>
                        </Form.Item>
                        <Form.Item name="tags" label="标签">
                            <Select mode="tags" tokenSeparators={[",", "，"]} placeholder="输入标签后回车" />
                        </Form.Item>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Form.Item name="category" label="分类">
                                <AutoComplete allowClear suffixIcon={<ChevronDown className="size-3.5" />} options={Array.from(new Set(assets.flatMap((item) => item.category ? [item.category] : []))).map((value) => ({ value }))} placeholder="选择或输入分类" />
                            </Form.Item>
                            <Form.Item name="source" label="来源">
                                <Input placeholder="手动添加 / 画布 / 素材库" />
                            </Form.Item>
                        </div>
                        {formKind === "text" ? (
                            <Form.Item name="content" label="文本内容" rules={[{ required: true, message: "请输入文本内容" }]}>
                                <Input.TextArea rows={8} placeholder="保存提示词、说明文案、参考描述等文本素材" />
                            </Form.Item>
                        ) : (
                            <Form.Item label={formKind === "image" ? "图片内容" : formKind === "video" ? "视频内容" : "音频内容"} required>
                                <div className="rounded-lg border border-dashed border-stone-300 p-4 dark:border-stone-700">
                                    <Space.Compact className="w-full">
                                        <Form.Item name="content" noStyle>
                                            <Input onChange={(event) => formKind === "image" ? changeImage(event.target.value, null) : setMediaDraft(null)} placeholder={formKind === "image" ? "填写图片 URL，或选择本地图片文件" : formKind === "video" ? "填写视频 URL，或选择本地视频文件" : "填写音频 URL，或选择本地音频文件"} />
                                        </Form.Item>
                                        <Button icon={<Upload className="size-4" />} onClick={() => (formKind === "image" ? imageInputRef.current?.click() : mediaInputRef.current?.click())}>
                                            上传
                                        </Button>
                                    </Space.Compact>
                                    <div className="mt-2">
                                        {formKind === "image" && imageDraft ? (
                                            <Typography.Text type="secondary" className="text-xs">
                                                {imageDraft.width}x{imageDraft.height} · {formatBytes(imageDraft.bytes)}
                                            </Typography.Text>
                                        ) : (formKind === "video" || formKind === "audio") && mediaDraft ? (
                                            <Typography.Text type="secondary" className="text-xs">
                                                {"width" in mediaDraft ? `${mediaDraft.width}x${mediaDraft.height} · ` : ""}{typeof mediaDraft.bytes === "number" ? formatBytes(mediaDraft.bytes) : ""} · {mediaDraft.mimeType}
                                            </Typography.Text>
                                        ) : (
                                            <Typography.Text type="secondary" className="text-xs">
                                                未选择文件
                                            </Typography.Text>
                                        )}
                                    </div>
                                </div>
                            </Form.Item>
                        )}
                    </Form>
                    <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 dark:border-stone-800 dark:bg-stone-950">
                        <Typography.Text strong>预览</Typography.Text>
                        <div className="mt-3 overflow-hidden rounded-lg border border-stone-200 bg-background dark:border-stone-800">
                            {coverUrl || imageDraft?.dataUrl ? (
                                <img src={coverUrl || imageDraft?.dataUrl} alt="" className="aspect-[4/3] w-full object-cover" />
                            ) : formKind === "video" && (mediaDraft?.url || content) ? (
                                <video src={mediaDraft?.url || content} className="aspect-[4/3] w-full bg-black object-contain" controls />
                            ) : formKind === "audio" && (mediaDraft?.url || content) ? (
                                <div className="flex aspect-[4/3] items-center justify-center bg-stone-100 p-5 dark:bg-stone-900"><audio src={mediaDraft?.url || content} controls className="w-full" /></div>
                            ) : (
                                <div className="flex aspect-[4/3] items-center justify-center bg-stone-100 p-5 text-center text-sm text-stone-500 dark:bg-stone-900">{content || "暂无封面"}</div>
                            )}
                            <div className="p-4">
                                <Typography.Text strong ellipsis className="block">
                                    {title || "未命名素材"}
                                </Typography.Text>
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                    {tags.length ? (
                                        tags.map((tag) => (
                                            <Tag key={tag} className="m-0">
                                                {tag}
                                            </Tag>
                                        ))
                                    ) : (
                                        <Tag className="m-0">未打标签</Tag>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <input
                    ref={coverInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                        void readCoverFile(event.target.files?.[0]);
                        event.target.value = "";
                    }}
                />
                <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                        void readImageFile(event.target.files?.[0]);
                        event.target.value = "";
                    }}
                />
                <input
                    ref={mediaInputRef}
                    type="file"
                    accept={formKind === "audio" ? "audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" : "video/*"}
                    className="hidden"
                    onChange={(event) => {
                        void readMediaFile(event.target.files?.[0]);
                        event.target.value = "";
                    }}
                />
            </Modal>

    );
}
