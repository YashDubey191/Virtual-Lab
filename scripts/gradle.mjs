// Runs the Android build (Gradle) with Android Studio's own Java and SDK,
// so nothing has to be set up by hand.
//   node scripts/gradle.mjs assembleDebug
//   node scripts/gradle.mjs bundleRelease
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const android = join(root, 'android');
const isWin = process.platform === 'win32';

function findJavaHome() {
  if (process.env.JAVA_HOME && existsSync(process.env.JAVA_HOME)) return process.env.JAVA_HOME;
  const candidates = isWin
    ? ['C:/Program Files/Android/Android Studio1/jbr', 'C:/Program Files/Android/Android Studio/jbr',
       join(os.homedir(), 'AppData/Local/Programs/Android Studio/jbr')]
    : ['/Applications/Android Studio.app/Contents/jbr/Contents/Home', '/opt/android-studio/jbr',
       join(os.homedir(), 'android-studio/jbr')];
  return candidates.find(p => existsSync(join(p, 'bin', isWin ? 'java.exe' : 'java')));
}
function findSdk() {
  const env = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (env && existsSync(env)) return env;
  const p = isWin ? join(os.homedir(), 'AppData/Local/Android/Sdk')
    : process.platform === 'darwin' ? join(os.homedir(), 'Library/Android/sdk') : join(os.homedir(), 'Android/Sdk');
  return existsSync(p) ? p : null;
}

const javaHome = findJavaHome();
const sdk = findSdk();
if (!javaHome) { console.error('Could not find Java. Install Android Studio, or set JAVA_HOME.'); process.exit(1); }
if (!sdk) { console.error('Could not find the Android SDK. Open Android Studio once, or set ANDROID_HOME.'); process.exit(1); }

// Gradle reads the SDK location from android/local.properties (not committed).
const localProps = join(android, 'local.properties');
const sdkLine = 'sdk.dir=' + sdk.replace(/\\/g, '/');
if (!existsSync(localProps) || !readFileSync(localProps, 'utf8').includes(sdkLine)) writeFileSync(localProps, sdkLine + '\n');

const gradlew = join(android, isWin ? 'gradlew.bat' : 'gradlew');
const args = process.argv.slice(2);
console.log(`> gradlew ${args.join(' ')}   (Java: ${javaHome})`);
const r = spawnSync(isWin ? 'cmd.exe' : gradlew, isWin ? ['/c', gradlew, ...args] : args, {
  cwd: android, stdio: 'inherit',
  env: { ...process.env, JAVA_HOME: javaHome, ANDROID_HOME: sdk }
});
process.exit(r.status ?? 1);
