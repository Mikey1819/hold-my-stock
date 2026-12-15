const { withAppBuildGradle, withAndroidManifest } = require('expo/config-plugins');

const KEYSTORE_BLOCK = `
// HoldMyStock: consistent signing across PC and GitHub Actions so APK updates
// install in-place and preserve the local SQLite database.
def holdMyStockKeystore = System.getenv('DEBUG_KEYSTORE_PATH') ?: "\${System.getProperty('user.home')}/.android/debug.keystore"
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

  return config;
}

module.exports = withConsistentSigning;
