#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import { zipSync } from "fflate";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = path.join(__dirname, "src");
const BUILD = path.join(__dirname, "build");
const BASE_MANIFEST_PATH = path.join(SRC, "manifest.json");
const SIEVE_SOURCE_PATH = path.join(__dirname, "Imagus-Sieve-RuBoard", "update.txt");

const args = new Set(process.argv.slice(2));
const isWatch = args.has("--watch");
const isDev = isWatch || args.has("--dev");

const SHARED_ESBUILD_OPTIONS = {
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

const APP_ENTRIES = [
    { in: path.join(SRC, "background", "service.ts"), out: path.join("background", "service.js") },
    { in: path.join(SRC, "content", "content.ts"), out: path.join("content", "content.js") },
    { in: path.join(SRC, "options", "options.ts"), out: path.join("options", "options.js") }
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

function createFirefoxManifest(baseManifest) {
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

async function clearDir(dir) {
    try {
        fs.rmSync(dir, { recursive: true, force: true });
    } catch (err) {
        // wait 2 sec
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (err.code === "EBUSY" && fs.existsSync(dir)) {
            for (const file of fs.readdirSync(dir)) {
                fs.rmSync(path.join(dir, file), { recursive: true, force: true });
            }
        } else {
            throw err;
        }
    }
}

async function bundleOnce(outDir) {
    const bundledInputs = new Set();

    for (const { in: entry, out } of APP_ENTRIES) {
        const outfile = path.join(outDir, out);
        fs.mkdirSync(path.dirname(outfile), { recursive: true });
        const result = await esbuild({
            ...SHARED_ESBUILD_OPTIONS,
            metafile: true,
            entryPoints: [entry],
            outfile
        });
        for (const input of Object.keys(result.metafile.inputs)) {
            const resolved = path.resolve(__dirname, input);
            if (resolved.startsWith(SRC + path.sep)) {
                bundledInputs.add(resolved);
            }
        }
    }

    const playerOut = path.join(outDir, PLAYER_BUNDLE.out);
    fs.mkdirSync(path.dirname(playerOut), { recursive: true });
    await esbuild({
        ...SHARED_ESBUILD_OPTIONS,
        stdin: {
            contents: PLAYER_BUNDLE.contents,
            resolveDir: __dirname,
            loader: "js"
        },
        outfile: playerOut
    });

    return bundledInputs;
}

function copyStaticTree(srcDir, destDir, excludedFiles) {
    fs.cpSync(srcDir, destDir, {
        recursive: true,
        filter: (src) => !excludedFiles.has(path.resolve(src))
    });
}

function copySieve(outDir) {
    if (!fs.existsSync(SIEVE_SOURCE_PATH)) {
        throw new Error(
            `Missing ${SIEVE_SOURCE_PATH}. Run "git submodule update --init" to fetch Imagus-Sieve-RuBoard.`
        );
    }
    const dest = path.join(outDir, "data", "sieve.json");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(SIEVE_SOURCE_PATH, dest);
}

function writeJson(filePath, data) {
    fs.writeFileSync(filePath, JSON.stringify(data, null, "\t") + "\n", "utf8");
}

function zipDir(sourceDir, outputPath) {
    const entries = fs
        .readdirSync(sourceDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => {
            const fullPath = path.join(entry.parentPath, entry.name);
            const zipPath = path.relative(sourceDir, fullPath).split(path.sep).join("/");
            return [zipPath, fullPath];
        })
        .sort(([a], [b]) => a.localeCompare(b));

    const files = Object.fromEntries(
        entries.map(([zipPath, fullPath]) => [zipPath, fs.readFileSync(fullPath)])
    );
    fs.writeFileSync(outputPath, zipSync(files, { level: 9 }));
}

async function build() {
    const modeLabel = isWatch ? "watch (dev)" : isDev ? "dev" : "production";
    console.log(`Cleaning build directory (${modeLabel})...`);
    await clearDir(BUILD);

    const baseManifest = JSON.parse(fs.readFileSync(BASE_MANIFEST_PATH, "utf8"));
    const firefoxManifest = createFirefoxManifest(baseManifest);
    const version = baseManifest.version;

    // --- Chrome ---
    const chromeDir = path.join(BUILD, "chrome");
    console.log(`\nBundling 'chrome'...`);
    const bundledInputs = await bundleOnce(chromeDir);
    const excludedFiles = new Set([BASE_MANIFEST_PATH, ...bundledInputs]);
    copyStaticTree(SRC, chromeDir, excludedFiles);
    copySieve(chromeDir);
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
    copySieve(firefoxDir);
    for (const rel of [
        path.join("background", "service.js"),
        path.join("content", "content.js"),
        path.join("options", "options.js"),
        path.join("lib", "videojs_mod.js"),
        path.join("lib", "videojs_mod.css")
    ]) {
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

function startWatch() {
    let timer = null;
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
        } catch (err) {
            console.error("\nError!", err.message || err);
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
        clearTimeout(timer);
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
    .catch((err) => {
        console.error("\nError!", err.message || err);
        process.exit(1);
    });
