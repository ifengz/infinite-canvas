type Vector = [number, number, number];

export type SceneObject = {
    id: string;
    name: string;
    shape: "box" | "sphere" | "cylinder" | "cone";
    position: Vector;
    size: Vector;
    color: string;
    locked: boolean;
};

function validVector(value: unknown, min: number): value is Vector {
    return Array.isArray(value) && value.length === 3 && [0, 1, 2].every((index) => {
        const coordinate = value[index];
        return Number.isFinite(coordinate) && coordinate >= min && coordinate <= 100;
    });
}

export function parseScene(value: unknown): SceneObject[] {
    if (!Array.isArray(value) || value.length > 64) throw new Error("场景必须是最多含 64 个对象的数组");
    const ids = new Set<string>();
    return Array.from(value, (item, index) => {
        const invalid = () => new Error(`第 ${index + 1} 个对象数据无效`);
        if (!item || typeof item !== "object" || Object.keys(item).length !== 7) throw invalid();
        const { id, name, shape, position, size, color, locked } = item;
        if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || ids.has(id)) throw new Error("对象 ID 无效或重复");
        if (typeof name !== "string" || !name.trim() || name.length > 60 || /[\u0000-\u001f]/.test(name)) throw invalid();
        if (!["box", "sphere", "cylinder", "cone"].includes(shape) || typeof locked !== "boolean") throw invalid();
        if (!validVector(position, -100) || !validVector(size, 0.01) || typeof color !== "string" || !/^#[\da-f]{6}$/i.test(color)) throw invalid();
        ids.add(id);
        return { id, name, shape, position, size, color, locked };
    });
}

export function applyModelEdits(objects: SceneObject[], selectedId: string | null, answer: string) {
    const edits = parseScene(JSON.parse(answer));
    if (!edits.length) throw new Error("模型没有返回修改内容");
    const next = new Map(objects.map((object) => [object.id, object]));
    if (selectedId !== null && (!next.has(selectedId) || edits.length !== 1 || edits[0].id !== selectedId)) {
        throw new Error("模型修改超出选中范围，已保留原场景");
    }
    for (const edit of edits) {
        if (edit.locked || next.get(edit.id)?.locked) throw new Error("模型不能更改锁定对象或锁定状态");
        next.set(edit.id, edit);
    }
    if (next.size > 64) throw new Error("场景最多支持 64 个对象");
    return Array.from(next.values());
}
