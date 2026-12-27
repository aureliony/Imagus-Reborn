#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild, type BuildOptions } from "esbuild";
import { zipSync } from "fflate";
import { needsAsyncTransform, transformToAsync } from "./scripts/async-transform.ts";
import { applySievePatches, type SievePatchMap } from "./scripts/sieve-patch.ts";
import { compileSmhRules, type RawSmhConfig, type SmhMappings } from "./scripts/smh-compiler.ts";
import { parseUboFilters } from "./scripts/ubo-filters-parse.ts";
import { hashSieveSource } from "./src/common/sieve-hash.ts";
import type { IframeRewriteRule, UboFilterRule } from "./src/types/config.ts";

interface BuildEntry {
    in: string;
    out: string;
}

interface Manifest {
    version: string;
    permissions: string[];
    [key: string]: unknown;
}

interface ErrWithCode extends Error {
    code?: string;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = path.join(__dirname, "src");
const BUILD = path.join(__dirname, "build");
const BASE_MANIFEST_PATH = path.join(SRC, "manifest.json");
const SIEVE_DIR = path.join(__dirname, "Imagus-Sieve-RuBoard");
const SIEVE_FILE_PATTERN = /^Imagus_sieve_.*\.json$/;
const SIEVE_PATCHES_PATH = path.join(SIEVE_DIR, "patches.json");
const UBO_FILTERS_FILE_PATTERN = /^uBO_FILTERS_.*\.txt$/;
const SMH_RULES_FILE_PATTERN = /^SMH_RULES_.*\.conf$/;
const SMH_MAPPINGS_PATH = path.join(SIEVE_DIR, "smh-mappings.json");
const EXTENSION_REWRITES_PATH = path.join(SIEVE_DIR, "extension-rewrites.json");

const args = new Set(process.argv.slice(2));
const isWatch = args.has("--watch");
const isDev = isWatch || args.has("--dev");

const SHARED_ESBUILD_OPTIONS: BuildOptions = {
    bundle: true,
    minify: !isDev,
    sourcemap: isDev ? "inline" : false,
    format: "iife",
    target: ["es2020"],
    loader: {
        ".woff": "dataurl",
        ".woff2": "dataurl",
        ".ttf": "dataurl",
        ".svg": "dataurl",
        ".png": "dataurl"
    }
};

const APP_ENTRIES: BuildEntry[] = [
    { in: path.join(SRC, "background", "service.ts"), out: path.join("background", "service.js") },
    { in: path.join(SRC, "content", "content.ts"), out: path.join("content", "content.js") },
    { in: path.join(SRC, "content", "main-world.ts"), out: path.join("content", "main_world.js") },
    { in: path.join(SRC, "options", "options.ts"), out: path.join("options", "options.js") },
    {
        in: path.join(SRC, "options", "options-init.ts"),
        out: path.join("options", "options-init.js")
    }
];

const PLAYER_BUNDLE = {
    out: path.join("lib", "videojs_mod.js"),
    contents: `
    import videojs from 'video.js';
    import '@videojs/http-streaming';
    import 'videojs-contrib-quality-levels';
    import 'videojs-max-quality-selector';
    import 'video.js/dist/video-js.css';
    import 'videojs-max-quality-selector/dist/videojs-max-quality-selector.css';
    globalThis.videojs = videojs;
  `
};

const FIREFOX_BUILT_FILES = [...APP_ENTRIES.map((e) => e.out), PLAYER_BUNDLE.out];

const FIREFOX_OVERRIDES = {
    browser_specific_settings: {
        gecko: {
            id: "{7653b5cb-d76d-442f-a98f-f3c83a118cf4}",
            strict_min_version: "136.0",
            data_collection_permissions: {
                required: ["none"]
            }
        }
    },
    optional_permissions: ["userScripts"],
    incognito: "spanning",
    background: {
        scripts: ["background/service.js"]
    }
};

function createFirefoxManifest(baseManifest: Manifest): Manifest {
    const { browser_specific_settings, optional_permissions, incognito, background } =
        FIREFOX_OVERRIDES;

    return {
        ...baseManifest,
        browser_specific_settings,
        permissions: baseManifest.permissions.filter((p) => p !== "userScripts"),
        optional_permissions,
        incognito,
        background
    };
}

async function clearDir(dir: string): Promise<void> {
    try {
        fs.rmSync(dir, { recursive: true, force: true });
    } catch (err: unknown) {
        // wait 2 sec
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if ((err as ErrWithCode)?.code === "EBUSY" && fs.existsSync(dir)) {
            for (const file of fs.readdirSync(dir)) {
                fs.rmSync(path.join(dir, file), { recursive: true, force: true });
            }
        } else {
            throw err;
        }
    }
}

async function bundleOnce(outDir: string): Promise<Set<string>> {
    const bundledInputs = new Set<string>();

    const stylesPath = path.join(SRC, "content", "styles.css");
    const stylesResult = await esbuild({
        entryPoints: [stylesPath],
        bundle: true,
        minify: !isDev,
        write: false,
        loader: SHARED_ESBUILD_OPTIONS.loader
    });
    const stylesCss = stylesResult.outputFiles[0]?.text ?? "";
    bundledInputs.add(stylesPath);
    const uboFilters = loadUboFilters();
    const iframeRewrites = loadIframeRewrites();

    for (const { in: entry, out } of APP_ENTRIES) {
        const outfile = path.join(outDir, out);
        fs.mkdirSync(path.dirname(outfile), { recursive: true });
        const isContent = out === path.join("content", "content.js");
        const result = await esbuild({
            ...SHARED_ESBUILD_OPTIONS,
            metafile: true,
            entryPoints: [entry],
            outfile,
            ...(isContent
                ? {
                      define: {
                          __IMAGUS_STYLES_CSS__: JSON.stringify(stylesCss),
                          __IMAGUS_UBO_FILTERS__: JSON.stringify(uboFilters),
                          __IMAGUS_IFRAME_REWRITES__: JSON.stringify(iframeRewrites)
                      }
                  }
                : {})
        });
        if (result.metafile) {
            for (const input of Object.keys(result.metafile.inputs)) {
                const resolved = path.resolve(__dirname, input);
                if (resolved.startsWith(SRC + path.sep)) {
                    bundledInputs.add(resolved);
                }
            }
        }
    }

    const playerOut = path.join(outDir, PLAYER_BUNDLE.out);
    fs.mkdirSync(path.dirname(playerOut), { recursive: true });
    const playerResult = await esbuild({
        ...SHARED_ESBUILD_OPTIONS,
        stdin: {
            contents: PLAYER_BUNDLE.contents,
            resolveDir: __dirname,
            loader: "js"
        },
        outfile: playerOut,
        write: false
    });
    const playerJs = playerResult.outputFiles.find((f) => f.path.endsWith(".js"))?.text ?? "";
    const playerCss = playerResult.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
    const cssBanner = playerCss
        ? `globalThis.__imagusVideojsCss=${JSON.stringify(playerCss)};\n`
        : "";
    fs.writeFileSync(playerOut, cssBanner + playerJs, "utf8");

    return bundledInputs;
}

function pruneEmptyDirs(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = path.join(dir, entry.name);
        pruneEmptyDirs(full);
        if (fs.readdirSync(full).length === 0) {
            fs.rmdirSync(full);
        }
    }
}

function copyStaticTree(srcDir: string, destDir: string, excludedFiles: Set<string>): void {
    const typesDir = path.join(SRC, "types");
    fs.cpSync(srcDir, destDir, {
        recursive: true,
        filter: (src) => {
            const resolved = path.resolve(src);
            if (resolved === typesDir || excludedFiles.has(resolved)) return false;
            return !resolved.endsWith(".ts");
        }
    });
    pruneEmptyDirs(destDir);
}

function findSingleSourcePath(dir: string, pattern: RegExp): string {
    if (!fs.existsSync(dir)) {
        throw new Error(
            `Missing ${dir}. Clone your sieve repository into Imagus-Sieve-RuBoard/ before building.`
        );
    }
    const matches = fs
        .readdirSync(dir)
        .filter((name) => pattern.test(name))
        .sort();
    if (matches.length !== 1) {
        throw new Error(
            `Expected exactly 1 file matching ${pattern} in ${dir}, found ${matches.length}${matches.length ? ` (${matches.join(", ")})` : ""}.`
        );
    }
    return path.join(dir, matches[0]);
}

function findSieveSourcePath(): string {
    return findSingleSourcePath(SIEVE_DIR, SIEVE_FILE_PATTERN);
}

function loadUboFilters(): UboFilterRule[] {
    const filtersPath = findSingleSourcePath(SIEVE_DIR, UBO_FILTERS_FILE_PATTERN);
    const rules = parseUboFilters(fs.readFileSync(filtersPath, "utf8"));
    console.log(
        `Parsed ${rules.length} uBO cosmetic filter rules from ${path.basename(filtersPath)}.`
    );
    return rules;
}

function loadIframeRewrites(): IframeRewriteRule[] {
    if (!fs.existsSync(EXTENSION_REWRITES_PATH)) return [];
    const rules = JSON.parse(fs.readFileSync(EXTENSION_REWRITES_PATH, "utf8")) as unknown;
    if (!Array.isArray(rules)) {
        throw new Error(`${EXTENSION_REWRITES_PATH} must contain a JSON array`);
    }
    for (const [idx, raw] of rules.entries()) {
        const rule = raw as Partial<IframeRewriteRule>;
        if (
            typeof rule.hostPattern !== "string" ||
            !rule.hostPattern ||
            typeof rule.idPattern !== "string" ||
            !rule.idPattern ||
            typeof rule.embedTemplate !== "string" ||
            !rule.embedTemplate
        ) {
            throw new Error(`Invalid iframe rewrite rule at index ${idx}`);
        }
        new RegExp(rule.hostPattern, "i");
        new RegExp(rule.idPattern);
        if (rule.startPattern !== undefined) {
            if (typeof rule.startPattern !== "string") {
                throw new Error(`Invalid startPattern in iframe rewrite rule at index ${idx}`);
            }
            new RegExp(rule.startPattern);
        }
    }
    console.log(
        `Loaded ${rules.length} iframe rewrite rule(s) from ${path.basename(EXTENSION_REWRITES_PATH)}.`
    );
    return rules as IframeRewriteRule[];
}

function loadSmhRules(): ReturnType<typeof compileSmhRules>["rules"] {
    const smhPath = findSingleSourcePath(SIEVE_DIR, SMH_RULES_FILE_PATTERN);
    const rawConfig = JSON.parse(fs.readFileSync(smhPath, "utf8")) as RawSmhConfig;
    const mappings: SmhMappings = fs.existsSync(SMH_MAPPINGS_PATH)
        ? (JSON.parse(fs.readFileSync(SMH_MAPPINGS_PATH, "utf8")) as SmhMappings)
        : {};
    const { rules, report } = compileSmhRules(rawConfig, mappings);
    console.log(
        `Compiled ${report.outputRules} SMH DNR rules from ${path.basename(smhPath)} (${report.cspEntries} CSP entries on main_frame/sub_frame, dropped ${report.droppedDead} dead, ${report.droppedOrphanedFragments} orphaned, deferred ${report.deferredFragments} dynamic-host fragment entries, mapped ${report.mappedFragments} fragment entries, deduped ${report.dedupedHeaders}).`
    );
    return rules;
}

function loadPatchedSieve(): {
    sieve: Record<string, Record<string, unknown>>;
    hasPatches: boolean;
    sourcePath: string;
} {
    const sourcePath = findSieveSourcePath();
    const rawSieve = JSON.parse(fs.readFileSync(sourcePath, "utf8")) as Record<
        string,
        Record<string, unknown>
    >;
    if (!fs.existsSync(SIEVE_PATCHES_PATH)) {
        return { sieve: rawSieve, hasPatches: false, sourcePath };
    }
    const patches = JSON.parse(fs.readFileSync(SIEVE_PATCHES_PATH, "utf8")) as SievePatchMap;
    return { sieve: applySievePatches(rawSieve, patches), hasPatches: true, sourcePath };
}

function buildSieveAsyncMap(
    sieve: Record<string, Record<string, unknown>>
): Record<string, string> {
    const out: Record<string, string> = {};
    let matched = 0;
    for (const [name, rule] of Object.entries(sieve)) {
        if (!rule || typeof rule.res !== "string" || !rule.res.startsWith(":\n")) continue;
        const raw = rule.res.slice(2);
        if (!needsAsyncTransform(raw)) continue;
        matched++;
        try {
            out[hashSieveSource(raw)] = transformToAsync(raw);
        } catch (err) {
            throw new Error(
                `Failed to async-transform sieve rule "${name}": ${err instanceof Error ? err.message : String(err)}`
            );
        }
    }
    console.log(
        `Compiled ${Object.keys(out).length} async sieve sidecar entries (${matched} matching rules).`
    );
    return out;
}

function writeSieveData(
    outDir: string,
    patched: {
        sieve: Record<string, Record<string, unknown>>;
        hasPatches: boolean;
        sourcePath: string;
    },
    sieveAsync: Record<string, string>,
    smhRules: ReturnType<typeof compileSmhRules>["rules"]
): void {
    const dataDir = path.join(outDir, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const sieveDest = path.join(dataDir, "sieve.json");
    if (patched.hasPatches) {
        writeJson(sieveDest, patched.sieve);
    } else {
        fs.copyFileSync(patched.sourcePath, sieveDest);
    }
    writeJson(path.join(dataDir, "sieve-async.json"), sieveAsync);
    writeJson(path.join(dataDir, "smh-rules.json"), smhRules);
}

function writeJson(filePath: string, data: unknown): void {
    fs.writeFileSync(filePath, JSON.stringify(data, null, "\t") + "\n", "utf8");
}

function zipDir(sourceDir: string, outputPath: string): void {
    const entries = fs
        .readdirSync(sourceDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => {
            const fullPath = path.join(entry.parentPath, entry.name);
            const zipPath = path.relative(sourceDir, fullPath).split(path.sep).join("/");
            return [zipPath, fullPath] as const;
        })
        .sort(([a], [b]) => a.localeCompare(b));

    const files = Object.fromEntries(
        entries.map(([zipPath, fullPath]) => [zipPath, fs.readFileSync(fullPath)])
    );
    fs.writeFileSync(outputPath, zipSync(files, { level: 9 }));
}

async function build(): Promise<void> {
    const modeLabel = isWatch ? "watch (dev)" : isDev ? "dev" : "production";
    console.log(`Cleaning build directory (${modeLabel})...`);
    await clearDir(BUILD);

    const baseManifest = JSON.parse(fs.readFileSync(BASE_MANIFEST_PATH, "utf8")) as Manifest;
    const firefoxManifest = createFirefoxManifest(baseManifest);
    const version = baseManifest.version;
    const smhRules = loadSmhRules();
    const patchedSieve = loadPatchedSieve();
    const sieveAsync = buildSieveAsyncMap(patchedSieve.sieve);

    // --- Chrome ---
    const chromeDir = path.join(BUILD, "chrome");
    console.log(`\nBundling 'chrome'...`);
    const bundledInputs = await bundleOnce(chromeDir);
    const excludedFiles = new Set([BASE_MANIFEST_PATH, ...bundledInputs]);
    copyStaticTree(SRC, chromeDir, excludedFiles);
    writeSieveData(chromeDir, patchedSieve, sieveAsync, smhRules);
    writeJson(path.join(chromeDir, "manifest.json"), baseManifest);

    if (!isDev) {
        const chromeZip = path.join(BUILD, `ImagusReborn_Chrome_v${version}.zip`);
        console.log("Zipping Chrome build...");
        zipDir(chromeDir, chromeZip);
    }

    // --- Firefox ---
    const firefoxDir = path.join(BUILD, "firefox");
    console.log(`\nCopying 'firefox'...`);
    copyStaticTree(SRC, firefoxDir, excludedFiles);
    writeSieveData(firefoxDir, patchedSieve, sieveAsync, smhRules);
    for (const rel of FIREFOX_BUILT_FILES) {
        const dest = path.join(firefoxDir, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.join(chromeDir, rel), dest);
    }
    writeJson(path.join(firefoxDir, "manifest.json"), firefoxManifest);

    if (!isDev) {
        const firefoxZip = path.join(BUILD, `ImagusReborn_Firefox_v${version}.zip`);
        console.log("Zipping Firefox build...");
        zipDir(firefoxDir, firefoxZip);
    }

    console.log(`\nDone! (${bundledInputs.size} bundled source files excluded automatically)`);
}

function startWatch(): void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running = false;
    let pending = false;

    const trigger = async () => {
        if (running) {
            pending = true;
            return;
        }
        running = true;
        try {
            await build();
        } catch (err: unknown) {
            console.error("\nError!", err instanceof Error ? err.message : err);
        } finally {
            running = false;
            if (pending) {
                pending = false;
                trigger();
            }
        }
    };

    console.log("Watching src/ for changes...");
    const watcher = fs.watch(SRC, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            console.log(`\nChange detected: ${filename}`);
            trigger();
        }, 150);
    });

    process.on("SIGINT", () => {
        watcher.close();
        process.exit(0);
    });
}

build()
    .then(() => {
        if (isWatch) startWatch();
    })
    .catch((err: unknown) => {
        console.error("\nError!", err instanceof Error ? err.message : err);
        process.exit(1);
    });
