// Copies only the files the app needs into www/ (the folder Capacitor packs
// into the Android app). The website itself is untouched: it still runs
// straight from index.html.
//
//   npm run build
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const www = join(root, 'www');
const fail = (msg) => { console.error('\n✖ ' + msg + '\n'); process.exit(1); };

// 1. Versions must match everywhere the user can see them.
const pkgVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const coreJs = readFileSync(join(root, 'js/core.js'), 'utf8');
const appVersion = (coreJs.match(/const APP_VERSION = '([^']+)'/) || [])[1];
if (appVersion !== pkgVersion) fail(`Version mismatch: package.json is ${pkgVersion} but js/core.js APP_VERSION is ${appVersion}.`);
const gradleFile = join(root, 'android/app/build.gradle');
if (existsSync(gradleFile)) {
  const versionName = (readFileSync(gradleFile, 'utf8').match(/versionName\s+"([^"]+)"/) || [])[1];
  if (versionName && versionName !== pkgVersion) fail(`Version mismatch: package.json is ${pkgVersion} but android/app/build.gradle versionName is ${versionName}.`);
}

// 2. Fresh copy of the web files.
rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
const copy = (rel) => {
  const from = join(root, rel);
  if (!existsSync(from)) fail(`Missing file: ${rel}`);
  cpSync(from, join(www, rel), { recursive: true });
};
copy('index.html');
copy('css');
copy('js');
copy('assets/logo.png');
for (const f of readdirSync(join(root, 'assets/fonts'))) copy('assets/fonts/' + f);

// 3. Capacitor's runtime (registerPlugin, SystemBars) — app copy only.
const capJs = join(root, 'node_modules/@capacitor/core/dist/capacitor.js');
if (!existsSync(capJs)) fail('Run "npm install" first (Capacitor core is missing).');
mkdirSync(join(www, 'js/vendor'), { recursive: true });
cpSync(capJs, join(www, 'js/vendor/capacitor.js'));
let html = readFileSync(join(www, 'index.html'), 'utf8');
const anchor = '<script defer src="js/core.js"></script>';
if (!html.includes(anchor)) fail('Could not find the core.js script tag in index.html.');
html = html.replace(anchor, '<script src="js/vendor/capacitor.js"></script>\n  ' + anchor);
writeFileSync(join(www, 'index.html'), html);

// 4. Every local file index.html or the CSS points to must exist.
const refs = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map(m => m[1]);
for (const r of refs) if (!existsSync(join(www, r))) fail(`index.html refers to ${r}, which is not in www/.`);
for (const f of readdirSync(join(www, 'css'))) {
  const css = readFileSync(join(www, 'css', f), 'utf8');
  for (const m of css.matchAll(/url\("?(\.\.\/[^")]+)"?\)/g)) {
    if (!existsSync(join(www, 'css', m[1]))) fail(`css/${f} refers to ${m[1]}, which is not in www/.`);
  }
}
if (/https?:\/\/(?!www\.w3\.org)/.test(html)) fail('index.html still loads something from the internet.');

console.log(`✔ www/ ready (version ${pkgVersion})`);
