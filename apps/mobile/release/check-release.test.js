/** @jest-environment node */
/* global __dirname, Buffer, expect, test */
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { checkLibraries, checkManifest } = require('./check-release');
const { addReleaseCheck } = require('../plugins/with-release-check');
const approved = require('./android-permissions.json');

const permission = (name, max) => `<uses-permission android:name="${name}"${max ? ` android:maxSdkVersion="${max}"` : ''} />`;
const manifest = (permissions, backup = 'false') => `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.yoyos.prueba">
    ${permissions.join('\n    ')}
    <application android:allowBackup="${backup}" android:label="Yoyos">
    </application>
</manifest>`;

/** A 64-bit ELF header with one LOAD segment of the given alignment. */
function elf(alignment) {
  const file = Buffer.alloc(64 + 56);
  file.write('\x7fELF', 'latin1');
  file[4] = 2;
  file[5] = 1;
  file.writeBigUInt64LE(64n, 32);
  file.writeUInt16LE(56, 54);
  file.writeUInt16LE(1, 56);
  file.writeUInt32LE(1, 64);
  file.writeBigUInt64LE(BigInt(alignment), 64 + 48);
  return file;
}

test('every approved permission passes, also with the application id of the test app', () => {
  const all = approved.map((entry) => permission(entry.name.replace('${applicationId}', 'com.yoyos.prueba'), entry.maxSdkVersion));
  expect(checkManifest(manifest(all), approved)).toEqual([]);
});

test('the release check names a permission outside the list, or with another limit', () => {
  const failures = checkManifest(manifest([
    permission('android.permission.RECORD_AUDIO'),
    permission('android.permission.BLUETOOTH'),
    permission('android.permission.CAMERA', 29),
    '<uses-permission-sdk-23 android:name="android.permission.READ_CONTACTS" />',
  ]), approved);
  expect(failures).toEqual([
    'permission outside the approved list: android.permission.RECORD_AUDIO',
    'permission android.permission.BLUETOOTH has maxSdkVersion none, the approved list says 30',
    'permission android.permission.CAMERA has maxSdkVersion 29, the approved list says none',
    'permission outside the approved list: android.permission.READ_CONTACTS',
  ]);
});

test('the release check fails when backup is allowed', () => {
  const failure = ['backup is allowed: android:allowBackup must be "false"'];
  expect(checkManifest(manifest([], 'true'), approved)).toEqual(failure);
  // Android allows it when the attribute is missing.
  expect(checkManifest(manifest([]).replace('android:allowBackup="false" ', ''), approved)).toEqual(failure);
});

test('the release check names a library without 16 KB pages', () => {
  const directory = mkdtempSync(join(tmpdir(), 'yoyos-libs-'));
  const write = (path, content) => {
    mkdirSync(join(directory, path, '..'), { recursive: true });
    writeFileSync(join(directory, path), content);
  };
  try {
    expect(checkLibraries(directory)).toEqual([expect.stringContaining('no arm64-v8a or x86_64 library found')]);
    write('lib/arm64-v8a/libfine.so', elf(0x4000));
    write('lib/armeabi-v7a/libold.so', elf(0x1000)); // 32-bit phones have no 16 KB pages
    expect(checkLibraries(directory)).toEqual([]);
    write('lib/arm64-v8a/libgojni.so', elf(0x1000));
    write('lib/x86_64/libbroken.so', 'x');
    expect(checkLibraries(directory)).toEqual([
      'library without 16 KB pages: lib/arm64-v8a/libgojni.so (LOAD alignment 0x1000)',
      'not a 64-bit ELF library: lib/x86_64/libbroken.so',
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the generated release build depends on the check', () => {
  const generated = addReleaseCheck('apply plugin: "com.android.application"\n');
  expect(generated).toContain('apply from: new File(rootDir, "../release/release-check.gradle")');
  expect(addReleaseCheck(generated)).toBe(generated);
  const gradle = readFileSync(join(__dirname, 'release-check.gradle'), 'utf8');
  expect(gradle).toContain('task.name == "package${suffix}" || task.name == "package${suffix}Bundle") task.dependsOn(check)');
  expect(require('../app.config.js').plugins).toContain('./plugins/with-release-check');
});
