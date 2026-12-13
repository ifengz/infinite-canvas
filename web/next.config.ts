import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { parseChangelog } from "@/lib/release";

const webDir = dirname(fileURLToPath(import.meta.url));
const localVersion = readFileSync(resolve(webDir, "../VERSION"), "utf8").trim() || "dev";
const localChangelog = readFileSync(resolve(webDir, "../CHANGELOG.md"), "utf8");

export default function nextConfig(phase: string): NextConfig {
    const isDev = phase === PHASE_DEVELOPMENT_SERVER;
    const releases = parseChangelog(localChangelog);
    const localReads = isDev && process.env.TURBOPACK && !process.env.API_BASE_URL;

    return {
        output: "standalone",
        distDir: isDev && process.env.PORT === "2327" ? ".next/compare" : ".next",
        rewrites: localReads ? async () => ({
            beforeFiles: ["/api/prompts", "/api/settings"].map((source) => ({ source, destination: `http://127.0.0.1:8080${source}` })),
            afterFiles: [],
            fallback: [],
        }) : undefined,
        allowedDevOrigins: isDev ? ["*.*.*.*"] : [],
        typescript: {
            ignoreBuildErrors: true,
        },
        env: {
            NEXT_PUBLIC_APP_VERSION: localVersion,
            NEXT_PUBLIC_APP_RELEASES: JSON.stringify(releases),
        },
    };
}
