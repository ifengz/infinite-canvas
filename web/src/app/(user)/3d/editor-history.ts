import { parseScene, type SceneObject } from "./scene";

export type Draft = { frames: SceneObject[][]; index: number; selectedId: string | null };
const frameLimit = 50;

export function readDraft(value: Draft | null): Draft {
    if (value === null) return { frames: [[]], index: 0, selectedId: null };
    const { frames, index, selectedId } = value;
    if (!Array.isArray(frames) || frames.length > frameLimit || !Number.isInteger(index) || index < 0 || index >= frames.length) throw new Error("场景历史无效");
    const parsed = Array.from(frames, parseScene);
    if (selectedId !== null && !parsed[index].some((object) => object.id === selectedId)) throw new Error("所选对象不存在");
    return { frames: parsed, index, selectedId };
}

export function record(draft: Draft, objects: SceneObject[], selectedId = draft.selectedId): Draft {
    const scene = parseScene(objects);
    const frames = [...draft.frames.slice(0, draft.index + 1), scene].slice(-frameLimit);
    return { frames, index: frames.length - 1, selectedId: scene.some((item) => item.id === selectedId) ? selectedId : null };
}

export function versions(draft: Draft, selected: SceneObject) {
    if (selected.locked) return [];
    const previous = new Map<string, { index: number; object: SceneObject }>();
    const current = JSON.stringify({ ...selected, locked: false });
    for (let index = draft.index - 1; index >= 0; index--) {
        const object = draft.frames[index].find((item) => item.id === selected.id);
        if (!object) break;
        const key = JSON.stringify({ ...object, locked: false });
        if (key !== current && !previous.has(key)) previous.set(key, { index, object });
    }
    return [...previous.values()];
}

export function restoreOptions(draft: Draft, selected: SceneObject) {
    const fields = ["color", "position", "size"] as const;
    const labels = { color: "颜色", position: "位置", size: "尺寸" };
    return versions(draft, selected).flatMap(({ index, object }) => {
        const step = `第 ${index} 步`;
        const options = [{ value: String(index), label: `${step} · ${object.color} · ${object.size.join(" × ")} · 位置 ${object.position.join(", ")}`, patch: { ...object, locked: false } }];
        const changed = fields.filter((field) => JSON.stringify(selected[field]) !== JSON.stringify(object[field]));
        if (changed.length > 1 || selected.shape !== object.shape || selected.name !== object.name) {
            for (const field of changed) {
                const value = field === "color" ? object.color : object[field].join(", ");
                options.push({ value: `${index}:${field}`, label: `${step} · 仅${labels[field]} ${value}`, patch: { ...selected, [field]: object[field] } });
            }
        }
        return options;
    });
}
