const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Allows local-network HTTP requests (e.g. http://192.168.x.x:43116)
 * for Local Wi-Fi Sync with Desktop Gnoril in Android release APKs.
 */
module.exports = function withLanNetwork(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (app && app.$) {
      app.$['android:usesCleartextTraffic'] = 'true';
    }
    return cfg;
  });
};
