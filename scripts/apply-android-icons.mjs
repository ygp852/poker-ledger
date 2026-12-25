#!/usr/bin/env node
/**
 * Customizes the generated Capacitor Android project for 老杨盈利榜:
 *  1) Applies real PNG icons converted from public/app-icon.jpg across all mipmap buckets
 *  2) Sets clean warm-ivory (#F4F5F2) & emerald (#0F3D33) launch colors
 *  3) Patches versionCode / versionName and AndroidManifest INTERNET + cleartext flags
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ANDROID_RES = path.join(ROOT, 'android', 'app', 'src', 'main', 'res');
const APP_GRADLE = path.join(ROOT, 'android', 'app', 'build.gradle');
const MANIFEST_PATH = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

const ICON_192 = path.join(ROOT, 'icons-generated', 'icon-192.png');
const ICON_512 = path.join(ROOT, 'icons-generated', 'icon-512.png');
const ICON_FG = path.join(ROOT, 'icons-generated', 'icon-foreground-512.png');

const MIPMAP_TARGETS = [
  { dir: 'mipmap-mdpi', launcher: ICON_192 },
  { dir: 'mipmap-hdpi', launcher: ICON_192 },
  { dir: 'mipmap-xhdpi', launcher: ICON_192 },
  { dir: 'mipmap-xxhdpi', launcher: ICON_512 },
  { dir: 'mipmap-xxxhdpi', launcher: ICON_512 }
];

function ensureFile(p) {
  if (!fs.existsSync(p)) {
    throw new Error(`Required PNG icon not found: ${p}`);
  }
}

function applyIcons() {
  ensureFile(ICON_192);
  ensureFile(ICON_512);
  ensureFile(ICON_FG);

  for (const { dir, launcher } of MIPMAP_TARGETS) {
    const outDir = path.join(ANDROID_RES, dir);
    fs.mkdirSync(outDir, { recursive: true });
    fs.copyFileSync(launcher, path.join(outDir, 'ic_launcher.png'));
    fs.copyFileSync(launcher, path.join(outDir, 'ic_launcher_round.png'));
    fs.copyFileSync(ICON_FG, path.join(outDir, 'ic_launcher_foreground.png'));
  }

  const valuesDir = path.join(ANDROID_RES, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });

  fs.writeFileSync(
    path.join(valuesDir, 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#F4F5F2</color>
</resources>
`
  );

  fs.writeFileSync(
    path.join(valuesDir, 'colors.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="colorPrimary">#0F3D33</color>
    <color name="colorPrimaryDark">#0F3D33</color>
    <color name="colorAccent">#115848</color>
    <color name="launchBg">#F4F5F2</color>
</resources>
`
  );

  const stylesPath = path.join(valuesDir, 'styles.xml');
  if (fs.existsSync(stylesPath)) {
    let styles = fs.readFileSync(stylesPath, 'utf8');
    if (!styles.includes('android:windowBackground') && styles.includes('AppTheme.NoActionBar"')) {
      styles = styles.replace(
        /<style name="AppTheme\.NoActionBar"[^>]*>/,
        (m) =>
          `${m}\n        <item name="android:windowBackground">@color/launchBg</item>\n        <item name="android:statusBarColor">@color/colorPrimary</item>`
      );
    }
    styles = styles.replace(
      /<item name="android:background">@drawable\/splash<\/item>/,
      '<item name="android:background">@color/launchBg</item>\n        <item name="android:statusBarColor">@color/colorPrimary</item>'
    );
    fs.writeFileSync(stylesPath, styles);
  }

  console.log('[apply-android-icons] Applied PNG icons & emerald/ivory launch theme.');
}

function patchGradleVersioning() {
  if (!fs.existsSync(APP_GRADLE)) return;
  const versionInfo = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  const versionName = (process.env.ANDROID_VERSION_NAME || versionInfo.version || '1.0.0').trim();
  const parsedCode = Number.parseInt(process.env.ANDROID_VERSION_CODE || '1', 10);
  const versionCode = Number.isFinite(parsedCode) && parsedCode > 0 ? parsedCode : 1;

  let gradle = fs.readFileSync(APP_GRADLE, 'utf8');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
  gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
  fs.writeFileSync(APP_GRADLE, gradle);
  console.log(`[apply-android-icons] Patched build.gradle (versionCode=${versionCode}, versionName=${versionName}).`);
}

function ensurePermissionsAndCleartext() {
  if (!fs.existsSync(MANIFEST_PATH)) return;
  let manifest = fs.readFileSync(MANIFEST_PATH, 'utf8');
  if (!manifest.includes('android.permission.INTERNET')) {
    manifest = manifest.replace(
      '<application',
      '    <uses-permission android:name="android.permission.INTERNET" />\n\n    <application'
    );
  }
  if (!manifest.includes('android.permission.RECORD_AUDIO')) {
    manifest = manifest.replace(
      '<application',
      '    <uses-permission android:name="android.permission.RECORD_AUDIO" />\n\n    <application'
    );
  }
  const capCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
  const allowCleartext = Boolean(capCfg?.server?.cleartext);
  if (allowCleartext && !manifest.includes('android:usesCleartextTraffic')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:usesCleartextTraffic="true"'
    );
  }
  fs.writeFileSync(MANIFEST_PATH, manifest);
}

applyIcons();
patchGradleVersioning();
ensurePermissionsAndCleartext();
