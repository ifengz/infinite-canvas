import assert from "node:assert/strict";
import test from "node:test";

const { checkDetailPreservation, imageCacheKey, shouldCompressNext, sortedCompressionOrder, REFERENCE_COMPRESS_THRESHOLD_BYTES, REFERENCE_COMPRESS_TARGET_BYTES } = await import(new URL("./image-upload-compress.ts", import.meta.url).href);

function samplePattern(width: number, height: number) {
    const data = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const block = (Math.floor(x / 7) + Math.floor(y / 5)) % 2 ? 200 : 40;
            data[y * width + x] = (block + (x % 3) * 3) & 255;
        }
    }
    return data;
}

test("20 MiB 阈值与 12 MiB 目标、按大小从大到小排序", () => {
    assert.equal(REFERENCE_COMPRESS_THRESHOLD_BYTES, 20 * 1024 * 1024);
    assert.equal(REFERENCE_COMPRESS_TARGET_BYTES, 12 * 1024 * 1024);
    assert.deepEqual(sortedCompressionOrder([{ size: 100 }, { size: 11000000 }, { size: 50 }, { size: 10200000 }]), [1, 3, 0, 2]);
    assert.equal(shouldCompressNext(12 * 1024 * 1024), false);
    assert.equal(shouldCompressNext(12 * 1024 * 1024 + 1), true);
});

test("完全一致的图像细节检查通过", () => {
    const a = samplePattern(128, 128);
    const report = checkDetailPreservation(a, a, 128, 128);
    assert.equal(report.ok, true);
    assert.ok(report.globalSsim > 0.99);
    assert.equal(report.minSharpnessRatio, 1);
});

test("小面积文字/边缘被抹糊会被局部指标拦截（即使全图平均 SSIM 仍达标）", () => {
    const a = samplePattern(256, 256);
    const blurred = new Uint8Array(a);
    for (let y = 40; y < 56; y++) {
        for (let x = 40; x < 56; x++) blurred[y * 256 + x] = 120;
    }
    const report = checkDetailPreservation(a, blurred, 256, 256);
    assert.ok(report.globalSsim >= 0.97);
    assert.equal(report.ok, false);
    assert.ok(report.minLocalSsim < 0.95);
});

test("非安全上下文（无 crypto.subtle，如 http://内网IP）下缓存 key 正常生成且按内容区分", async () => {
    const f1 = { size: 4, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer };
    const f2 = { size: 4, arrayBuffer: async () => new Uint8Array([1, 2, 3, 5]).buffer };
    const secureKey = await imageCacheKey(f1);
    const originalCrypto = globalThis.crypto;
    try {
        Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true });
        const insecureK1 = await imageCacheKey(f1);
        const insecureK1Again = await imageCacheKey(f1);
        const insecureK2 = await imageCacheKey(f2);
        assert.equal(insecureK1, insecureK1Again);
        assert.notEqual(insecureK1, insecureK2);
        assert.notEqual(insecureK1, secureKey);
    } finally {
        Object.defineProperty(globalThis, "crypto", { value: originalCrypto, configurable: true });
    }
});

test("渐变锐度明显下降会被锐度比拦截", () => {
    const a = new Uint8Array(128 * 128);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) a[y * 128 + x] = x % 4 < 2 ? 30 : 225;
    const b = new Uint8Array(128 * 128);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
        const sum = a[y * 128 + Math.max(0, x - 2)] + a[y * 128 + Math.max(0, x - 1)] + a[y * 128 + x] + a[y * 128 + Math.min(127, x + 1)] + a[y * 128 + Math.min(127, x + 2)];
        b[y * 128 + x] = Math.round(sum / 5);
    }
    const report = checkDetailPreservation(a, b, 128, 128);
    assert.equal(report.ok, false);
    assert.ok(report.minSharpnessRatio < 0.85);
});
