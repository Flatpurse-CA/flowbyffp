import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.flatpurse.flow',
  appName: 'Flow',
  // Only the offline page. The app itself loads from the live site below, so the
  // website's public folder doesn't need to be packed into the phone apps.
  webDir: 'native',
  // The phone apps load the real production site instead of a bundled static
  // copy: flow.flatpurse.com is a full Next.js app (server actions, API
  // routes, webhooks) that a static `cap copy` export would break.
  server: {
    url: 'https://flow.flatpurse.com',
    cleartext: false,
    // Shown when the phone is offline.
    errorPath: 'index.html',
  },
  // iOS has its own Terminal plugin (ios/App/App/TerminalPlugin.swift). The npm
  // plugin is for Android only, and both together would pull in Stripe's SDK twice.
  ios: { includePlugins: [] },
};

export default config;
