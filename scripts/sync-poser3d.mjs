// Sync pinned upstream ComfyUI-Poser3D frontend + CC0 characters into web/public.
// Upstream files are copied verbatim; only index.html gets one adapter <script> tag.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(readFileSync(join(root, "scripts/poser3d.lock.json"), "utf8"));
const work = mkdtempSync(join(tmpdir(), "poser3d-sync-"));
const publicDir = join(root, "web/public");
const uiDir = join(publicDir, "poser3d_ui");
const assetsDir = join(publicDir, "poser3d_assets");
const charactersDir = join(assetsDir, "characters");
const uiStage = join(publicDir, ".poser3d_ui.staging");
const charactersStage = join(publicDir, ".poser3d_characters.staging");
const adapter = join(publicDir, "poser3d_host_adapter.js");

try {
    if (!existsSync(adapter)) throw new Error("missing web/public/poser3d_host_adapter.js");
    execFileSync("git", ["init", "-q"], { cwd: work });
    execFileSync("git", ["remote", "add", "origin", `https://github.com/${lock.repo}.git`], { cwd: work });
    execFileSync("git", ["fetch", "-q", "--depth", "1", "origin", lock.ref], { cwd: work });
    execFileSync("git", ["checkout", "-q", "FETCH_HEAD"], { cwd: work });

    rmSync(uiStage, { recursive: true, force: true });
    rmSync(charactersStage, { recursive: true, force: true });
    cpSync(join(work, "frontend"), uiStage, { recursive: true });
    cpSync(join(work, "assets/characters"), charactersStage, { recursive: true });
    cpSync(join(work, "LICENSE"), join(uiStage, "LICENSE"));
    cpSync(join(work, "NOTICE"), join(uiStage, "NOTICE"));

    const index = join(uiStage, "index.html");
    const html = readFileSync(index, "utf8").replace("<head>", '<head>\n    <script src="/poser3d_host_adapter.js"></script>');
    if (!html.includes('src="/poser3d_host_adapter.js"')) throw new Error("failed to inject host adapter into index.html");
    writeFileSync(index, html);

    const glbFiles = readdirSync(charactersStage).filter((name) => name.endsWith(".glb"));
    if (!glbFiles.length) throw new Error("characters copy failed");

    mkdirSync(assetsDir, { recursive: true });
    rmSync(uiDir, { recursive: true, force: true });
    renameSync(uiStage, uiDir);
    rmSync(charactersDir, { recursive: true, force: true });
    renameSync(charactersStage, charactersDir);

    console.log(`poser3d synced: ${lock.repo}@${lock.ref.slice(0, 10)} -> web/public/poser3d_ui + web/public/poser3d_assets/characters (${glbFiles.length} glb)`);
} finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(uiStage, { recursive: true, force: true });
    rmSync(charactersStage, { recursive: true, force: true });
}
