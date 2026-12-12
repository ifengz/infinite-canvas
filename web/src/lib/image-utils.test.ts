import assert from "node:assert/strict";
import test from "node:test";

const { clearedImageOrigin, clipboardSourceUrl, editedAssetOrigin, matchesImageImport, webSource } = await import(new URL("./image-utils.ts", import.meta.url).href);

const sourceUrl = "https://example.org/catalog";
const sourceImageUrl = "https://cdn.example.org/item.png";
const metadata = { source: "canvas", nodeId: "original", sourceUrl, sourceImageUrl, custom: 42 };
const image = { dataUrl: "blob:original", storageKey: "image:original" };
const asset = { kind: "image", source: "example.org", metadata, data: image };

test("only the clipboard header identifies the page, not the image link or fragment text", () => {
    const html = `<a href="https://shop.example.org/cart"><img src="${sourceImageUrl}"></a>`;
    assert.equal(clipboardSourceUrl(html), undefined);
    assert.equal(clipboardSourceUrl(`${html}\nSourceURL:${sourceUrl}`), undefined);
    assert.equal(clipboardSourceUrl(`Version:1.0\r\nSourceURL:${sourceUrl}\r\n${html}`), sourceUrl);
    assert.equal(clipboardSourceUrl(`SourceURL:https://user:pass@example.org/\n${html}`), undefined);
    assert.deepEqual(webSource({ sourceUrl: "javascript:void(0)", sourceImageUrl }), { sourceUrl: undefined, sourceImageUrl });
});

test("repeated web drops require the same position, page and image", () => {
    assert.equal(matchesImageImport(metadata, metadata, true), true);
    assert.equal(matchesImageImport(metadata, metadata, false), false);
    assert.equal(matchesImageImport(metadata, { sourceImageUrl }, true), false);
    assert.equal(matchesImageImport(metadata, { sourceUrl, sourceImageUrl: `${sourceImageUrl}?v=2` }, true), false);
});

test("a screenshot can be reused anywhere until its image is replaced", () => {
    const original = { screenshotHash: "first" };
    assert.equal(matchesImageImport(original, original, false), true);
    assert.equal(matchesImageImport(original, { screenshotHash: "second" }, true), false);
    assert.equal(matchesImageImport({ ...original, ...clearedImageOrigin }, original, true), false);
    assert.equal(matchesImageImport({ ...metadata, ...clearedImageOrigin }, metadata, true), false);
});

test("retitling keeps the origin; changing file, URL or kind removes it", () => {
    assert.deepEqual(editedAssetOrigin(asset, { ...asset, title: "new" }, { ...image }), { source: asset.source, metadata });
    for (const replacement of [null, { ...image, storageKey: "image:new" }]) {
        const result = editedAssetOrigin(asset, asset, replacement);
        assert.equal(result.source, "手动添加");
        assert.deepEqual(JSON.parse(JSON.stringify(result.metadata)), { source: "manual", custom: 42 });
    }
    assert.equal(editedAssetOrigin(asset, { kind: "text", source: "user label" }, null).source, "user label");
});

test("only an actual change to saved link text detaches its web origin", () => {
    const text = { ...asset, kind: "text", data: { content: sourceUrl } };
    assert.equal(editedAssetOrigin(text, { ...text, content: ` ${sourceUrl} ` }, null).metadata.sourceUrl, sourceUrl);
    assert.equal(editedAssetOrigin(text, { ...text, content: "changed" }, null).metadata.sourceUrl, undefined);
});
