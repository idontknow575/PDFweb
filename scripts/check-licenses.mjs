import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const lockPath = path.join(rootDir, 'package-lock.json');

// 接受所有常見 OSI / FSF 開源與寬鬆字型授權；禁止專有、未授權或不可再散佈之授權
const ALLOWED_LICENSES = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'OFL-1.1',
  'Zlib',
  'Unlicense',
  'MPL-2.0',
  'LGPL-2.1',
  'LGPL-2.1-only',
  'LGPL-2.1-or-later',
  'LGPL-3.0',
  'LGPL-3.0-only',
  'LGPL-3.0-or-later',
  'GPL-2.0',
  'GPL-2.0-only',
  'GPL-2.0-or-later',
  'GPL-2.0-with-font-exception',
  'GPL-3.0',
  'GPL-3.0-only',
  'GPL-3.0-or-later',
  'AGPL-3.0',
  'AGPL-3.0-only',
  'AGPL-3.0-or-later',
]);

function isApprovedOpenSource(license) {
  if (!license || typeof license !== 'string') return false;
  const trimmed = license.trim();
  if (ALLOWED_LICENSES.has(trimmed)) return true;

  // 支援 SPDX OR / AND 複合表達式
  if (trimmed.includes(' OR ')) {
    const parts = trimmed
      .replace(/[()]/g, '')
      .split(' OR ')
      .map((s) => s.trim());
    return parts.some((p) => isApprovedOpenSource(p));
  }
  if (trimmed.includes(' AND ')) {
    const parts = trimmed
      .replace(/[()]/g, '')
      .split(' AND ')
      .map((s) => s.trim());
    return parts.every((p) => isApprovedOpenSource(p));
  }
  return false;
}

const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
const packages = lock.packages || {};
const violations = [];
const summary = [];

for (const [pkgPath, info] of Object.entries(packages)) {
  if (!pkgPath) continue; // root package
  const name = info.name || pkgPath.replace(/^.*node_modules\//, '');
  let license = info.license;

  if (!license) {
    const pkgJsonPath = path.join(rootDir, pkgPath, 'package.json');
    if (fs.existsSync(pkgJsonPath)) {
      const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
      license =
        typeof pkgJson.license === 'string'
          ? pkgJson.license
          : pkgJson.license?.type || '';
    }
  }

  summary.push({
    name,
    version: info.version || 'unknown',
    license: license || 'UNKNOWN',
    dev: Boolean(info.dev),
  });

  if (!isApprovedOpenSource(license)) {
    violations.push({ name, version: info.version, license: license || 'UNKNOWN' });
  }
}

console.log(`Checked ${summary.length} packages in package-lock.json.`);
if (violations.length > 0) {
  console.error('Disallowed, proprietary, or unknown licenses detected:');
  for (const v of violations) {
    console.error(`  - ${v.name}@${v.version}: ${v.license}`);
  }
  process.exit(1);
}
console.log('All packages use approved open-source licenses.');
