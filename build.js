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
const EXCLUDED_DIRS = [
  path.join(SRC, 'player'),
  path.join(SRC, 'vendor'),
];

const BUNDLES = [
  { entry: path.join(SRC, 'player', 'index.js'), out: path.join('lib', 'videojs_mod.js') },
  { entry: path.join(SRC, 'vendor', 'acorn.js'), out: path.join('lib', 'acorn.min.js') },
  { entry: path.join(SRC, 'vendor', 'beautify.js'), out: path.join('lib', 'beautify.min.js') },
  { entry: path.join(SRC, 'vendor', 'ace.js'), out: path.join('lib', 'ace', 'ace.js') },
];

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

async function bundleVendors(outDir) {
  for (const { entry, out } of BUNDLES) {
    const outfile = path.join(outDir, out);
    fs.mkdirSync(path.dirname(outfile), { recursive: true });
    await esbuild({
      entryPoints: [entry],
      bundle: true,
      minify: true,
      format: 'iife',
      target: ['es2020'],
      outfile,
      loader: {
        '.woff': 'dataurl',
        '.woff2': 'dataurl',
        '.ttf': 'dataurl',
        '.svg': 'dataurl',
        '.png': 'dataurl',
      },
    });
  }
}

async function copyTree(srcDir, destDir) {
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    filter: (src) => !EXCLUDED_DIRS.some((dir) => src === dir || src.startsWith(dir + path.sep)),
  });
  await bundleVendors(destDir);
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
  await copyTree(SRC, chromeDir);
  fs.rmSync(path.join(chromeDir, 'manifest_firefox.json'));

  const chromeVersion = readVersion(path.join(chromeDir, 'manifest.json'));
  const chromeZip = path.join(BUILD, `ImagusReborn_Chrome_v${chromeVersion}.zip`);
  console.log('Zipping Chrome build...');
  await zipDir(chromeDir, chromeZip);

  // --- Firefox ---
  const firefoxDir = path.join(BUILD, 'firefox');
  console.log(`\nCopying 'src' to 'firefox'`);
  await copyTree(SRC, firefoxDir);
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
