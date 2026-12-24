#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createWriteStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ZipArchive } from 'archiver';
import { build as esbuild } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = path.join(__dirname, 'src');
const BUILD = path.join(__dirname, 'build');

const EXCLUDED_FILES = new Set([
  path.join(SRC, 'common', 'app.js'),
  path.join(SRC, 'common', 'grants.js'),
  path.join(SRC, 'common', 'keybindings.js'),
  path.join(SRC, 'common', 'keybindings-legacy.js'),
  path.join(SRC, 'background', 'async_transform.js'),
  path.join(SRC, 'background', 'service.js'),
  path.join(SRC, 'content', 'content.js'),
  path.join(SRC, 'content', 'utils.js'),
  path.join(SRC, 'content', 'video.js'),
  path.join(SRC, 'content', 'media-actions.js'),
  path.join(SRC, 'content', 'caption.js'),
  path.join(SRC, 'content', 'gallery.js'),
  path.join(SRC, 'content', 'fullzoom.js'),
  path.join(SRC, 'content', 'resolver.js'),
  path.join(SRC, 'content', 'shortcuts.js'),
  path.join(SRC, 'options', 'options.js'),
  path.join(SRC, 'options', 'SieveUI.js'),
  path.join(SRC, 'options', 'shortcuts.js'),
  path.join(SRC, 'options', 'ace-mode-regex.js'),
]);

const SHARED_ESBUILD_OPTIONS = {
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  loader: {
    '.woff': 'dataurl',
    '.woff2': 'dataurl',
    '.ttf': 'dataurl',
    '.svg': 'dataurl',
    '.png': 'dataurl',
  },
};

const APP_ENTRIES = [
  { in: path.join(SRC, 'background', 'service.js'), out: path.join('background', 'service.js') },
  { in: path.join(SRC, 'content', 'content.js'), out: path.join('content', 'content.js') },
  { in: path.join(SRC, 'options', 'options.js'), out: path.join('options', 'options.js') },
];

const PLAYER_BUNDLE = {
  out: path.join('lib', 'videojs_mod.js'),
  contents: `
    import videojs from 'video.js';
    import '@videojs/http-streaming';
    import 'videojs-contrib-quality-levels';
    import 'videojs-max-quality-selector';
    import 'video.js/dist/video-js.css';
    import 'videojs-max-quality-selector/dist/videojs-max-quality-selector.css';
    globalThis.videojs = videojs;
  `,
};

async function clearDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    // wait 2 sec
    await new Promise(resolve => setTimeout(resolve, 2000));
    if (err.code === 'EBUSY' && fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir)) {
        fs.rmSync(path.join(dir, file), { recursive: true, force: true });
      }
    } else {
      throw err;
    }
  }
}

async function bundleOnce(outDir) {
  for (const { in: entry, out } of APP_ENTRIES) {
    const outfile = path.join(outDir, out);
    fs.mkdirSync(path.dirname(outfile), { recursive: true });
    await esbuild({
      ...SHARED_ESBUILD_OPTIONS,
      entryPoints: [entry],
      outfile,
    });
  }

  const playerOut = path.join(outDir, PLAYER_BUNDLE.out);
  fs.mkdirSync(path.dirname(playerOut), { recursive: true });
  await esbuild({
    ...SHARED_ESBUILD_OPTIONS,
    stdin: {
      contents: PLAYER_BUNDLE.contents,
      resolveDir: __dirname,
      loader: 'js',
    },
    outfile: playerOut,
  });
}

function copyStaticTree(srcDir, destDir) {
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    filter: (src) => !EXCLUDED_FILES.has(src),
  });
}

function readVersion(manifestPath) {
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8')).version;
}

function zipDir(sourceDir, outputPath) {
  return new Promise((resolve, reject) => {
    const out = createWriteStream(outputPath);
    const archive = new ZipArchive({ zlib: { level: 9 } });
    out.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(out);
    archive.directory(sourceDir, false);
    archive.finalize();
  });
}

async function build() {
  console.log('Cleaning build directory...');
  await clearDir(BUILD);

  // --- Chrome ---
  const chromeDir = path.join(BUILD, 'chrome');
  console.log(`\nCopying 'src' to 'chrome'`);
  copyStaticTree(SRC, chromeDir);
  await bundleOnce(chromeDir);
  fs.rmSync(path.join(chromeDir, 'manifest_firefox.json'));

  const chromeVersion = readVersion(path.join(chromeDir, 'manifest.json'));
  const chromeZip = path.join(BUILD, `ImagusReborn_Chrome_v${chromeVersion}.zip`);
  console.log('Zipping Chrome build...');
  await zipDir(chromeDir, chromeZip);

  // --- Firefox ---
  const firefoxDir = path.join(BUILD, 'firefox');
  console.log(`\nCopying 'src' to 'firefox'`);
  copyStaticTree(SRC, firefoxDir);
  for (const rel of [
    path.join('background', 'service.js'),
    path.join('content', 'content.js'),
    path.join('options', 'options.js'),
    path.join('lib', 'videojs_mod.js'),
    path.join('lib', 'videojs_mod.css'),
  ]) {
    const dest = path.join(firefoxDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(chromeDir, rel), dest);
  }
  fs.renameSync(
    path.join(firefoxDir, 'manifest_firefox.json'),
    path.join(firefoxDir, 'manifest.json')
  );

  const firefoxVersion = readVersion(path.join(firefoxDir, 'manifest.json'));
  const firefoxZip = path.join(BUILD, `ImagusReborn_Firefox_v${firefoxVersion}.zip`);
  console.log('Zipping Firefox build...');
  await zipDir(firefoxDir, firefoxZip);

  console.log('\nDone!');
}

build().catch(err => {
  console.error('\nError!', err.message || err);
  process.exit(1);
});
