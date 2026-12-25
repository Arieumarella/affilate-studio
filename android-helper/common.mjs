import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const MUMU_PORTS = [16384, 7555, 5555, 5557, 16416, 16448];

export function findAdbBin() {
  if (process.env.ADB_BIN && fs.existsSync(process.env.ADB_BIN)) {
    return process.env.ADB_BIN;
  }
  try {
    execFileSync('adb', ['version'], { stdio: 'ignore' });
    return 'adb';
  } catch {
    // scan common Windows locations (Android SDK & MuMu Player built-in adb)
  }

  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates = [
    path.join(localAppData, 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
    'C:\\Program Files\\Netease\\MuMuPlayer-12.0\\shell\\adb.exe',
    'C:\\Program Files\\Netease\\MuMu Player 12\\shell\\adb.exe',
    'C:\\Program Files\\Netease\\MuMu\\emulator\\nemu\\vmonitor\\bin\\adb_server.exe',
    'C:\\Program Files (x86)\\Netease\\MuMu\\emulator\\nemu\\vmonitor\\bin\\adb_server.exe',
    'D:\\Program Files\\Netease\\MuMuPlayer-12.0\\shell\\adb.exe',
    'D:\\Program Files\\Netease\\MuMu Player 12\\shell\\adb.exe',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  throw new Error(
    'adb.exe tidak ditemukan. Install Android Platform Tools atau pastikan MuMu Player terpasang (atau set env ADB_BIN).',
  );
}

export function listOnlineDevices(adbBin) {
  const out = execFileSync(adbBin, ['devices'], { encoding: 'utf8' });
  const devices = [];
  for (const line of out.split(/\r?\n/).slice(1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [serial, state] = trimmed.split(/\s+/);
    if (serial && state === 'device') {
      devices.push(serial);
    }
  }
  return devices;
}

export function ensureConnectedDevice(adbBin, preferredSerial = process.env.ADB_SERIAL) {
  if (preferredSerial) {
    if (preferredSerial.includes(':')) {
      try {
        execFileSync(adbBin, ['connect', preferredSerial], { stdio: 'ignore', timeout: 8000 });
      } catch {
        // verify below
      }
    }
    const online = listOnlineDevices(adbBin);
    if (online.includes(preferredSerial)) return preferredSerial;
    throw new Error(`Device ${preferredSerial} tidak online. Cek USB Debugging / MuMu Player.`);
  }

  let online = listOnlineDevices(adbBin);
  if (online.length > 0) return online[0];

  for (const port of MUMU_PORTS) {
    const addr = `127.0.0.1:${port}`;
    try {
      execFileSync(adbBin, ['connect', addr], { stdio: 'ignore', timeout: 4000 });
    } catch {
      // ignore closed port
    }
    online = listOnlineDevices(adbBin);
    if (online.includes(addr)) return addr;
  }

  throw new Error(
    'Belum ada HP Android / MuMu Player yang terhubung ke adb.\n' +
      '- Jika pakai MuMu Player: buka MuMu Player dulu, lalu pastikan ADB aktif di Settings.\n' +
      '- Jika pakai HP fisik: colok USB, aktifkan Developer Options + USB Debugging, lalu setujui popup Izinkan.',
  );
}

export function checkCaptchaOrAuth(xmlText) {
  const hit = xmlText.match(
    /(captcha|verifikasi keamanan|geser untuk|slide to verify|puzzle|security check|masuk untuk melanjutkan|log in to continue)/i,
  );
  return hit ? hit[1] : null;
}

export function summarizeUiXml(xmlText) {
  const items = [];
  const nodeRe = /<node\b[^>]*>/g;
  let m;
  while ((m = nodeRe.exec(xmlText)) !== null) {
    const tag = m[0];
    const text = (tag.match(/\btext="([^"]*)"/)?.[1] || '').trim();
    const desc = (tag.match(/\bcontent-desc="([^"]*)"/)?.[1] || '').trim();
    const rid = (tag.match(/\bresource-id="([^"]*)"/)?.[1] || '').trim();
    const label = text || desc;
    if (!label) continue;
    items.push({ label, rid });
  }
  return items;
}
