import { zipSync, strToU8 } from "fflate";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileSync } from "node:fs";

const nodes = [];
function add(id, type, title, metadata) {
    const index = nodes.length;
    nodes.push({ id, type, title, metadata, position: { x: 80 + index % 5 * 245, y: 100 + Math.floor(index / 5) * 300 }, width: 210, height: 200 });
}
add("config", "config", "回归配置", { generationMode: "image", composerContent: "原始提示词" });
add("group", "group", "回归分组", {});
add("member", "text", "组内文案", { groupId: "group", content: "搜索命中内容" });
add("import", "image", "普通上传", { status: "success", content: "/guide-mint.webp" });
add("batch", "image", "回归批次", { isBatchRoot: true, batchChildIds: ["front", "side"], primaryImageId: "front", content: "/guide-front.webp", status: "success", generationType: "generation" });
for (const side of ["front", "side"]) add(side, "image", side, { batchRootId: "batch", status: "success", generationType: "generation", content: `/guide-${side}.webp`, startedAt: 100 });
add("failure", "image", "回归失败", { status: "error", errorDetails: "回归测试失败样本", generationType: "generation", startedAt: 200 });
for (let index = 0; index < 200; index++) add(`note${index}`, "text", `测试文案${index}`, { content: `第 ${index} 项` });
const project = { title: "Sidebar-E2E-208", nodes, connections: [] };
const path = join(tmpdir(), "canvas-sidebar-e2e.zip");
writeFileSync(path, zipSync({ "projects.json": strToU8(JSON.stringify({ projects: [{ project, files: [] }] })) }));
console.log(path);
