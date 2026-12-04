// Patches the generated android/ project for release signing with the CI keystore.
// Idempotent: exits 0 without changes when the release signing block is already present.
// Required env: ANDROID_KEYSTORE_FILE (path to the .p12), ANDROID_KEYSTORE_PASSWORD,
// ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD.
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const androidDir = path.resolve(import.meta.dirname, '..', 'android');
const buildGradlePath = path.join(androidDir, 'app', 'build.gradle');

const required = [
  'ANDROID_KEYSTORE_FILE',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEY_ALIAS',
  'ANDROID_KEY_PASSWORD',
];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing env: ${missing.join(', ')}`);
  process.exit(1);
}

const props = [
  `RELEASE_STORE_FILE=${process.env.ANDROID_KEYSTORE_FILE}`,
  `RELEASE_STORE_PASSWORD=${process.env.ANDROID_KEYSTORE_PASSWORD}`,
  `RELEASE_KEY_ALIAS=${process.env.ANDROID_KEY_ALIAS}`,
  `RELEASE_KEY_PASSWORD=${process.env.ANDROID_KEY_PASSWORD}`,
].join('\n');
writeFileSync(path.join(androidDir, 'release-signing.properties'), `${props}\n`, { mode: 0o600 });

const marker = 'cash-habibi release signing';
let gradle = readFileSync(buildGradlePath, 'utf8');
if (gradle.includes(marker)) {
  console.log('Signing block already present; left unchanged.');
  process.exit(0);
}

const preamble = `
// ${marker}
def releaseSigningProps = new Properties()
def releaseSigningFile = rootProject.file('release-signing.properties')
if (releaseSigningFile.exists()) {
    releaseSigningProps.load(new FileInputStream(releaseSigningFile))
}

`;

const releaseConfig = `
        release {
            if (releaseSigningFile.exists()) {
                storeFile file(releaseSigningProps['RELEASE_STORE_FILE'])
                storePassword releaseSigningProps['RELEASE_STORE_PASSWORD']
                keyAlias releaseSigningProps['RELEASE_KEY_ALIAS']
                keyPassword releaseSigningProps['RELEASE_KEY_PASSWORD']
            }
        }
`;

if (/signingConfigs\s*\{/.test(gradle)) {
  // RN's template already has signingConfigs { debug { ... } }; add release inside it.
  gradle = gradle.replace(/signingConfigs\s*\{/, (m) => `${m}${releaseConfig}`);
} else {
  const androidOpen = gradle.indexOf('android {');
  if (androidOpen === -1) {
    console.error('Could not find android { block in app/build.gradle');
    process.exit(1);
  }
  const insertAt = gradle.indexOf('\n', androidOpen) + 1;
  gradle = `${gradle.slice(0, insertAt)}\n    signingConfigs {${releaseConfig}    }\n${gradle.slice(insertAt)}`;
}

// Attach the release signing config to the release build type (only when the properties exist).
const releaseRe = /(buildTypes\s*\{[\s\S]*?release\s*\{)([\s\S]*?)(\n\s*\})/m;
const match = gradle.match(releaseRe);
if (!match) {
  console.error('Could not find buildTypes.release in app/build.gradle');
  process.exit(1);
}
if (!match[2].includes('signingConfig signingConfigs.release')) {
  gradle = gradle.replace(
    releaseRe,
    `$1$2\n            if (releaseSigningFile.exists()) { signingConfig signingConfigs.release }$3`,
  );
}

writeFileSync(buildGradlePath, preamble + gradle);
console.log('Release signing configured.');
