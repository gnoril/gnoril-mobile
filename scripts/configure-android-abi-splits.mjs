import fs from 'node:fs';
import path from 'node:path';

export const RELEASE_ABIS = ['arm64-v8a', 'armeabi-v7a'];

export function patchGradleProperties(src, abis = RELEASE_ABIS) {
  const value = `reactNativeArchitectures=${abis.join(',')}`;
  if (/^reactNativeArchitectures\s*=.*$/m.test(src)) {
    return src.replace(/^reactNativeArchitectures\s*=.*$/m, value);
  }
  const suffix = src.endsWith('\n') || src.length === 0 ? '' : '\n';
  return `${src}${suffix}${value}\n`;
}

export function patchAppBuildGradle(src, abis = RELEASE_ABIS) {
  let out = src;

  if (/def\s+enableSeparateBuildPerCPUArchitecture\s*=\s*false/.test(out)) {
    out = out.replace(
      /def\s+enableSeparateBuildPerCPUArchitecture\s*=\s*false/,
      'def enableSeparateBuildPerCPUArchitecture = true'
    );
  }

  if (!/\bsplits\s*\{/.test(out)) {
    const includeList = abis.map((a) => `"${a}"`).join(', ');
    const splitsBlock = [
      '    splits {',
      '        abi {',
      '            enable true',
      '            reset()',
      `            include ${includeList}`,
      '            universalApk false',
      '        }',
      '    }',
    ].join('\n');

    out = out.replace(/^android\s*\{/m, `android {\n${splitsBlock}`);
  }

  return out;
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isMain) {
  const propsPath = path.resolve('android/gradle.properties');
  const appGradlePath = path.resolve('android/app/build.gradle');

  if (fs.existsSync(propsPath)) {
    const props = fs.readFileSync(propsPath, 'utf8');
    fs.writeFileSync(propsPath, patchGradleProperties(props), 'utf8');
    console.log(`[abi-splits] Set reactNativeArchitectures=${RELEASE_ABIS.join(',')} in android/gradle.properties`);
  }

  if (fs.existsSync(appGradlePath)) {
    const gradle = fs.readFileSync(appGradlePath, 'utf8');
    fs.writeFileSync(appGradlePath, patchAppBuildGradle(gradle), 'utf8');
    console.log(`[abi-splits] Enabled per-ABI APK splits (${RELEASE_ABIS.join(', ')}) in android/app/build.gradle`);
  }
}
