import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.lovable.p9444b7b6261c4f408a4fa03f717ae338.ghareeb20261218verified',
  appName: 'Quran Fluent Reader (Verified)',
  webDir: 'dist',
  plugins: {
    SplashScreen: {
      launchShowDuration: 2000,
      backgroundColor: '#F7F5F0',
      showSpinner: false,
    },
    CapacitorUpdater: {
      autoUpdate: false,
    },
  },
};

export default config;
