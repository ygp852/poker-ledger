#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const mode = (process.env.CAP_MODE || 'live').trim().toLowerCase();
const liveUrl = (process.env.CAP_LIVE_URL || 'http://124.220.175.49/ledger/').trim();

const isOffline = mode === 'offline';

const config = isOffline
  ? {
      appId: 'com.laoyang.pokerledger.offline',
      appName: '老杨盈利榜(离线)',
      webDir: 'dist',
      backgroundColor: '#f4f5f2',
      android: {
        backgroundColor: '#f4f5f2',
        allowMixedContent: false,
        captureInput: false,
        webContentsDebuggingEnabled: false
      },
      server: {
        androidScheme: 'https'
      }
    }
  : {
      appId: 'com.laoyang.pokerledger',
      appName: '老杨盈利榜',
      webDir: 'dist',
      backgroundColor: '#f4f5f2',
      android: {
        backgroundColor: '#f4f5f2',
        allowMixedContent: true,
        captureInput: false,
        webContentsDebuggingEnabled: false
      },
      server: {
        url: liveUrl,
        cleartext: liveUrl.startsWith('http://'),
        allowNavigation: ['124.220.175.49', 'ygp852.github.io']
      }
    };

fs.writeFileSync(
  path.join(ROOT, 'capacitor.config.json'),
  JSON.stringify(config, null, 2) + '\n',
  'utf8'
);

console.log(`[configure-capacitor] mode=${mode}, appId=${config.appId}, appName=${config.appName}`);
