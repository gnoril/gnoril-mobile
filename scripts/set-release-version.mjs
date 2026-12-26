import fs from 'node:fs';
import path from 'node:path';

/**
 * Computes a monotonic Android versionCode from semver X.Y.Z
 * (e.g. 0.1.0 -> 100, 1.2.3 -> 10203).
 */
export function computeVersionCode(version) {
  const match = String(version || '').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return 1;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  return Math.max(1, major * 10000 + minor * 100 + patch);
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isMain) {
  const pkgPath = path.resolve('package.json');
  const appPath = path.resolve('app.json');

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const app = JSON.parse(fs.readFileSync(appPath, 'utf8'));

  const inputArg = (process.argv[2] || '').trim().replace(/^v/i, '');
  const version = inputArg || String(pkg.version || '0.1.0');
  const versionCode = computeVersionCode(version);

  pkg.version = version;
  app.expo = app.expo || {};
  app.expo.version = version;
  app.expo.android = app.expo.android || {};
  app.expo.android.versionCode = versionCode;

  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  fs.writeFileSync(appPath, `${JSON.stringify(app, null, 2)}\n`);

  process.stdout.write(`version=${version}\n`);
  process.stdout.write(`tag=v${version}\n`);
  process.stdout.write(`version_code=${versionCode}\n`);
}
