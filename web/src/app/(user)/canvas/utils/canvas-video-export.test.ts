import assert from "node:assert/strict";
import test from "node:test";

const { sequenceExportDimensions, validateVideoTrimRange, exportVideoSequenceMp4, MAX_SEQUENCE_EXPORT_CLIPS } = await import(new URL("./canvas-video-export.ts", import.meta.url).href);

test("sequence export presets produce standard even dimensions", () => {
    assert.deepEqual(sequenceExportDimensions("16:9", 854, 480), { width: 1280, height: 720 });
    assert.deepEqual(sequenceExportDimensions("1:1", 854, 480), { width: 1080, height: 1080 });
    assert.deepEqual(sequenceExportDimensions("9:16", 854, 480), { width: 720, height: 1280 });
    assert.deepEqual(sequenceExportDimensions("original", 853, 479), { width: 854, height: 480 });
});

test("video trim rejects inverted or out-of-range intervals", () => {
    assert.equal(validateVideoTrimRange(0, 5, 5), "");
    assert.match(validateVideoTrimRange(2, 2.2, 5), /0.5 秒/);
    assert.match(validateVideoTrimRange(4, 3, 5), /无效/);
    assert.match(validateVideoTrimRange(0, 6, 5), /不能超过/);
});

test("sequence export caps unbounded clip counts before loading files", async () => {
    await assert.rejects(exportVideoSequenceMp4([], "16:9", false), /最多导出/);
    await assert.rejects(exportVideoSequenceMp4(new Array(MAX_SEQUENCE_EXPORT_CLIPS + 1).fill("http://invalid"), "16:9", false), /最多导出/);
});
