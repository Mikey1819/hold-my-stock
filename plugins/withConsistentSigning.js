const fs = require('node:fs');
const path = require('node:path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
} = require('expo/config-plugins');

const KEYSTORE_BLOCK = `
// HoldMyStock: consistent signing across PC and GitHub Actions so APK updates
// install in-place and preserve the local SQLite database.
def holdMyStockKeystore = System.getenv('DEBUG_KEYSTORE_PATH') ?: "\${System.getProperty('user.home')}/.android/debug.keystore"
`;

const EXTRA_PROGUARD_RULES = `
# HoldMyStock: protect reflection-loaded Expo autolinking, SQLite v2, SecureStore,
# SplashScreen, WorkManager, and gesture/screen packages if R8 is ever enabled.
-keep class expo.modules.ExpoModulesPackageList { *; }
-keep class expo.modules.ExpoModulesV2ModuleList { *; }
-keep class expo.modules.** { *; }
-keep class io.github.expo.** { *; }
-keep class androidx.work.** { *; }
-keep class * extends androidx.room.RoomDatabase { *; }
-keep class com.swmansion.** { *; }
`;

/**
 * Configures Android release builds to sign with the same debug.keystore used
 * locally and in GitHub Actions (DEBUG_KEYSTORE secret), matching My-Ledger's
 * zero-data-loss update strategy.
 */
function withConsistentSigning(config) {
  config = withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;

    if (!contents.includes('holdMyStockKeystore')) {
      contents = KEYSTORE_BLOCK + '\n' + contents;
    }

    // Replace debug signingConfig block (or insert consistent debug + release signingConfigs)
    const signingConfigsRegex = /signingConfigs\s*\{[\s\S]*?\n    \}/;
    const replacementSigningConfigs = `signingConfigs {
        debug {
            storeFile file(holdMyStockKeystore)
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
        release {
            storeFile file(holdMyStockKeystore)
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }`;

    if (signingConfigsRegex.test(contents)) {
      contents = contents.replace(signingConfigsRegex, replacementSigningConfigs);
    }

    // Ensure buildTypes.release signs with signingConfigs.release (without touching buildTypes.debug)
    contents = contents.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
      '$1signingConfig signingConfigs.release'
    );

    mod.modResults.contents = contents;
    return mod;
  });

  config = withAndroidManifest(config, (mod) => {
    const app = mod.modResults.manifest.application?.[0];
    if (app && app.$) {
      app.$['android:allowBackup'] = 'true';
    }
    return mod;
  });

  // Disable R8 minification in release APKs: Expo SDK 58's default template enables
  // R8 full-mode shrinking, which strips reflection-loaded expo.modules.ExpoModulesPackageList
  // and Expo Modules v2 classes (causing an immediate crash on Android launch).
  config = withGradleProperties(config, (mod) => {
    const overrides = {
      'android.enableMinifyInReleaseBuilds': 'false',
      'android.enableShrinkResourcesInReleaseBuilds': 'false',
    };
    for (const [key, value] of Object.entries(overrides)) {
      const existing = mod.modResults.find(
        (item) => item.type === 'property' && item.key === key
      );
      if (existing) {
        existing.value = value;
      } else {
        mod.modResults.push({ type: 'property', key, value });
      }
    }
    return mod;
  });

  // Defense-in-depth ProGuard keep rules in case minification is ever toggled on manually.
  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const proguardPath = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'proguard-rules.pro'
      );
      if (fs.existsSync(proguardPath)) {
        const current = fs.readFileSync(proguardPath, 'utf8');
        if (!current.includes('expo.modules.ExpoModulesPackageList')) {
          fs.writeFileSync(proguardPath, `${current.trimEnd()}\n${EXTRA_PROGUARD_RULES}`, 'utf8');
        }
      }
      return mod;
    },
  ]);

  return config;
}

module.exports = withConsistentSigning;
