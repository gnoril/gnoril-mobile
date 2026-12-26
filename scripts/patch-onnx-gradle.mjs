import fs from 'node:fs';
import path from 'node:path';

/**
 * Gradle 9 removed the deprecated org.gradle.util.VersionNumber class that
 * onnxruntime-react-native@1.24.3 still calls on line 250 of android/build.gradle,
 * even though line 69 already defines REACT_NATIVE_MINOR_VERSION.
 */
const target = path.resolve(
  'node_modules/onnxruntime-react-native/android/build.gradle'
);

if (fs.existsSync(target)) {
  const src = fs.readFileSync(target, 'utf8');
  const legacy = 'if (VersionNumber.parse(REACT_NATIVE_VERSION) < VersionNumber.parse("0.71"))';
  const fixed = 'if (REACT_NATIVE_MINOR_VERSION < 71)';

  if (src.includes(legacy)) {
    fs.writeFileSync(target, src.replace(legacy, fixed), 'utf8');
    console.log('[patch-onnx-gradle] Patched onnxruntime-react-native/android/build.gradle for Gradle 9.');
  }
}
