// Dynamic Expo config: keeps package ID fixed forever and sets a monotonic
// Android versionCode so updates from GitHub Releases or PC always install
// directly over the existing app without wiping SQLite data.

const parsedBuild = Number.parseInt(process.env.BUILD_NUMBER ?? '', 10);
const buildNumber = Number.isFinite(parsedBuild) && parsedBuild > 0 ? parsedBuild : 1;
const runNumber = process.env.GITHUB_RUN_NUMBER || null;
const appVersion =
  process.env.APP_VERSION || (runNumber ? `1.0.${runNumber}` : `1.0.${buildNumber}`);

module.exports = {
  expo: {
    name: 'HoldMyStock',
    slug: 'hold-my-stock',
    version: appVersion,
    orientation: 'portrait',
    icon: './assets/images/icon.png',
    scheme: 'holdmystock',
    userInterfaceStyle: 'automatic',
    ios: {
      bundleIdentifier: 'com.personal.holdmystock',
      buildNumber: String(buildNumber),
      icon: './assets/images/icon.png',
    },
    android: {
      package: 'com.personal.holdmystock',
      versionCode: buildNumber,
      adaptiveIcon: {
        backgroundColor: '#090C10',
        foregroundImage: './assets/images/android-icon-foreground.png',
        backgroundImage: './assets/images/android-icon-background.png',
        monochromeImage: './assets/images/android-icon-monochrome.png',
      },
      predictiveBackGestureEnabled: false,
    },
    web: {
      output: 'single',
      favicon: './assets/images/favicon.png',
    },
    plugins: [
      'expo-router',
      [
        'expo-splash-screen',
        {
          backgroundColor: '#090C10',
          image: './assets/images/splash-icon.png',
          imageWidth: 160,
        },
      ],
      'expo-sqlite',
      '@react-native-community/datetimepicker',
      'expo-notifications',
      'expo-background-task',
      'expo-secure-store',
      'expo-sharing',
      './plugins/withConsistentSigning',
    ],
    experiments: {
      typedRoutes: true,
      reactCompiler: true,
    },
    extra: {
      buildNumber,
      buildLabel: runNumber ? `gh-${runNumber}` : process.env.BUILD_LABEL || 'local',
      schemaVersion: 3,
      repoSlug: 'Mikey1819/hold-my-stock',
    },
  },
};
