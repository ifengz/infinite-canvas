import assert from "node:assert/strict";
import test from "node:test";

import { buildComparison, isCanvasColor, providerColor, PROVIDER_FALLBACK, type Row } from "./model-price-comparison";

function row(over: Partial<Row>): Row {
    return { rowKey: "r", model: "m", provider: "p", unitPrice: 0.05, source: "auto", ...over };
}

test("buildComparison keeps the lowest price per provider and only comparable models", () => {
    const { comparable, providers } = buildComparison([
        row({ model: "a", provider: "grsai", unitPrice: 0.09, resolution: "4K" }),
        row({ model: "a", provider: "grsai", unitPrice: 0.0371 }),
        row({ model: "a", provider: "relaycore", unitPrice: 0.055 }),
        row({ model: "solo", provider: "grsai", unitPrice: 0.01 }),
    ]);
    assert.deepEqual(providers, ["grsai", "relaycore"]);
    assert.deepEqual(comparable, [["a", new Map([["grsai", 0.0371], ["relaycore", 0.055]])]]);
});

test("buildComparison drops rows with empty model/provider or non-positive price", () => {
    const { comparable } = buildComparison([
        row({ model: " ", provider: "grsai" }),
        row({ model: "a", provider: "" }),
        row({ model: "a", provider: "grsai", unitPrice: 0 }),
        row({ model: "a", provider: "grsai", unitPrice: 0.0371 }),
        row({ model: "a", provider: "relaycore", unitPrice: -1 }),
        row({ model: "a", provider: "tokenfree", unitPrice: Number.NaN }),
        row({ model: "a", provider: "gemiaude", unitPrice: 0.035 }),
    ]);
    assert.deepEqual(comparable, [["a", new Map([["grsai", 0.0371], ["gemiaude", 0.035]])]]);
});

test("buildComparison sorts models by their cheapest offer", () => {
    const { comparable } = buildComparison([
        row({ model: "expensive", provider: "grsai", unitPrice: 0.16 }),
        row({ model: "expensive", provider: "relaycore", unitPrice: 0.055 }),
        row({ model: "cheap", provider: "grsai", unitPrice: 0.0371 }),
        row({ model: "cheap", provider: "relaycore", unitPrice: 0.06 }),
    ]);
    assert.deepEqual(comparable.map(([model]) => model), ["cheap", "expensive"]);
});

test("isCanvasColor accepts only what canvas fillStyle can parse", () => {
    for (const value of ["#008a39", "#fff", "#ffffffff", "rgb(83, 190, 112)", "rgba(0,0,0,0.5)", " RGB(1,2,3) "]) {
        assert.ok(isCanvasColor(value), value);
    }
    for (const value of ["", "oklch(0.7 0.1 200)", "lab(50% 20 30)", "color(srgb 1 0 0)", "var(--x)", "transparent"]) {
        assert.ok(!isCanvasColor(value), value);
    }
});

test("providerColor is stable and case-insensitive, unknown providers reuse a fixed slot", () => {
    assert.equal(providerColor("GRSai"), "--provider-grsai");
    assert.equal(providerColor("tokenfree"), "--provider-tokenfree");
    assert.equal(providerColor("someone-else"), providerColor("someone-else"));
    assert.ok(PROVIDER_FALLBACK[providerColor("someone-else")]);
});
