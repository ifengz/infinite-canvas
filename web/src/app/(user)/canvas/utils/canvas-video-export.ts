import type { Input as MediabunnyInput, InputAudioTrack, InputVideoTrack } from "mediabunny";

export type SequenceExportRatio = "original" | "16:9" | "1:1" | "9:16";

export const MAX_SEQUENCE_EXPORT_CLIPS = 30;

export function sequenceExportDimensions(ratio: SequenceExportRatio, baseWidth: number, baseHeight: number) {
    if (ratio === "16:9") return { width: 1280, height: 720 };
    if (ratio === "1:1") return { width: 1080, height: 1080 };
    if (ratio === "9:16") return { width: 720, height: 1280 };
    const width = Math.max(2, Math.round(baseWidth / 2) * 2);
    const height = Math.max(2, Math.round(baseHeight / 2) * 2);
    return { width, height };
}

export function validateVideoTrimRange(start: number, end: number, duration: number) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end - start < 0.5) return "起止时间无效，片段至少保留 0.5 秒";
    if (Number.isFinite(duration) && duration > 0 && end > duration + 0.05) return `结束时间不能超过视频时长（${duration.toFixed(1)} 秒）`;
    return "";
}

export async function trimVideoToMp4(blob: Blob, start: number, end: number) {
    const { Input, ALL_FORMATS, BlobSource, Output, Mp4OutputFormat, BufferTarget, Conversion, QUALITY_HIGH, canEncodeAudio, canEncodeVideo } = await import("mediabunny");
    if (!await canEncodeVideo("avc")) throw new Error("当前浏览器不支持导出 H.264 视频");
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    try {
        const withAudio = await canEncodeAudio("aac");
        const conversion = await Conversion.init({
            input, output, tracks: "primary", trim: { start, end },
            video: { codec: "avc", quality: QUALITY_HIGH },
            audio: withAudio ? { codec: "aac", quality: QUALITY_HIGH } : { discard: true },
        });
        if (!conversion.isValid) throw new Error("当前浏览器无法解码该视频");
        await conversion.execute();
        return new Blob([target.buffer!], { type: "video/mp4" });
    } finally {
        input.dispose();
    }
}

export async function exportVideoSequenceMp4(
    sources: string[], ratio: SequenceExportRatio, includeAudio: boolean,
    onProgress?: (label: string) => void, signal?: AbortSignal,
) {
    if (!sources.length || sources.length > MAX_SEQUENCE_EXPORT_CLIPS) throw new Error(`一次最多导出 ${MAX_SEQUENCE_EXPORT_CLIPS} 个镜头`);
    const [{ Input, ALL_FORMATS, BlobSource, Output, Mp4OutputFormat, BufferTarget, VideoSampleSource, VideoSampleSink, AudioSampleSource, AudioSampleSink, AudioSample, QUALITY_HIGH, canEncodeAudio, canEncodeVideo }, { downloadRemoteMedia }] = await Promise.all([
        import("mediabunny"),
        import("@/services/file-storage"),
    ]);
    if (!await canEncodeVideo("avc")) throw new Error("当前浏览器不支持导出 H.264 视频");
    const withAudio = includeAudio && await canEncodeAudio("aac");
    type Clip = { input: MediabunnyInput; video: InputVideoTrack; audio: InputAudioTrack | null; duration: number };
    const openClip = async (index: number): Promise<Clip> => {
        const blob = await downloadRemoteMedia(sources[index], { signal });
        const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
        const video = await input.getPrimaryVideoTrack();
        if (!video) { input.dispose(); throw new Error("所选节点中没有视频轨"); }
        const audio = withAudio ? await input.getPrimaryAudioTrack() : null;
        return { input, video, audio, duration: await video.computeDuration() };
    };

    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    try {
        const first = await openClip(0);
        const sampleRate = first.audio?.sampleRate || 48000;
        const channels = first.audio?.numberOfChannels || 2;
        const { width, height } = sequenceExportDimensions(ratio, first.video.displayWidth, first.video.displayHeight);
        const videoSource = new VideoSampleSource({ codec: "avc", quality: QUALITY_HIGH, transform: { width, height, fit: "contain" } });
        const audioSource = withAudio ? new AudioSampleSource({ codec: "aac", quality: QUALITY_HIGH, transform: { sampleRate, numberOfChannels: channels } }) : null;
        output.addVideoTrack(videoSource);
        if (audioSource) output.addAudioTrack(audioSource);
        await output.start();

        if (audioSource) {
            const frames = 1024;
            await audioSource.add(new AudioSample({ data: new Float32Array(frames * channels), format: "f32-planar", sampleRate, numberOfChannels: channels, numberOfFrames: frames, timestamp: 0 }));
        }
        let videoOffset = 0;
        let audioCursor = 1024 / sampleRate;
        let pending: Clip | null = first;
        for (let index = 0; index < sources.length; index++) {
            signal?.throwIfAborted();
            const clip = pending || await openClip(index);
            pending = null;
            try {
                onProgress?.(`正在编码第 ${index + 1}/${sources.length} 个镜头…`);
                for await (const sample of new VideoSampleSink(clip.video).samples()) {
                    const next = sample.clone();
                    next.setTimestamp(videoOffset + sample.timestamp);
                    await videoSource.add(next);
                    next.close();
                    sample.close();
                }
                if (audioSource && clip.audio) {
                    let shift: number | null = null;
                    for await (const sample of new AudioSampleSink(clip.audio).samples()) {
                        if (shift === null) shift = Math.max(videoOffset, audioCursor) - sample.timestamp;
                        const timestamp = sample.timestamp + shift;
                        const duration = sample.duration;
                        const next = sample.clone();
                        next.setTimestamp(timestamp);
                        await audioSource.add(next);
                        sample.close();
                        audioCursor = Math.max(audioCursor, timestamp + duration);
                    }
                }
                videoOffset += clip.duration;
            } finally {
                clip.input.dispose();
            }
        }
        videoSource.close();
        audioSource?.close();
        await output.finalize();
        onProgress?.("正在生成文件…");
        return new Blob([target.buffer!], { type: "video/mp4" });
    } catch (error) {
        await output.cancel().catch(() => undefined);
        throw error;
    }
}
