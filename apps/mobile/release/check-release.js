// Checks what a release build is about to package: its permissions, backup and 16 KB pages.
// release-check.gradle runs it, and build-go.sh uses the library check. No dependency.
const { readFileSync, readdirSync } = require('node:fs');
const { basename, dirname, join } = require('node:path');

const PAGE_SIZE = 16384;
// 32-bit libraries never run with 16 KB pages.
const ARCHITECTURES = ['arm64-v8a', 'x86_64'];

const attribute = (tag, name) => tag.match(new RegExp(`\\sandroid:${name}\\s*=\\s*["']([^"']*)["']`))?.[1];

function checkManifest(manifest, approved) {
  const xml = manifest.replace(/<!--[\s\S]*?-->/g, '');
  const applicationId = xml.match(/<manifest\s[^>]*?\spackage\s*=\s*"([^"]+)"/)?.[1] ?? '';
  const allowed = new Map(approved.map((entry) => [entry.name.replace('${applicationId}', applicationId), entry.maxSdkVersion]));
  const failures = [];
  for (const [tag] of xml.matchAll(/<uses-permission(?:-sdk-\d+)?\s[^>]*>/g)) {
    const name = attribute(tag, 'name');
    const max = attribute(tag, 'maxSdkVersion');
    if (!allowed.has(name)) failures.push(`permission outside the approved list: ${name}`);
    else if (String(allowed.get(name)) !== String(max)) {
      failures.push(`permission ${name} has maxSdkVersion ${max ?? 'none'}, the approved list says ${allowed.get(name) ?? 'none'}`);
    }
  }
  const application = xml.match(/<application\s[^>]*>/)?.[0] ?? '';
  if (attribute(application, 'allowBackup') !== 'false') failures.push('backup is allowed: android:allowBackup must be "false"');
  return failures;
}

/** The smallest alignment of the LOAD segments of a 64-bit little-endian ELF library. */
function loadAlignment(elf) {
  if (elf.length < 64 || elf.toString('latin1', 0, 4) !== '\x7fELF' || elf[4] !== 2 || elf[5] !== 1) return undefined;
  const offset = Number(elf.readBigUInt64LE(32));
  const size = elf.readUInt16LE(54);
  const alignments = Array.from({ length: elf.readUInt16LE(56) }, (_, index) => offset + index * size)
    .filter((header) => elf.readUInt32LE(header) === 1)
    .map((header) => Number(elf.readBigUInt64LE(header + 48)));
  return alignments.length ? Math.min(...alignments) : undefined;
}

function checkLibraries(directory) {
  const libraries = readdirSync(directory, { recursive: true })
    .map(String)
    .filter((path) => path.endsWith('.so') && ARCHITECTURES.includes(basename(dirname(path))))
    .sort();
  // An empty or moved directory must not pass.
  if (!libraries.length) return [`no ${ARCHITECTURES.join(' or ')} library found in ${directory}`];
  return libraries.flatMap((path) => {
    const alignment = loadAlignment(readFileSync(join(directory, path)));
    if (alignment === undefined) return [`not a 64-bit ELF library: ${path}`];
    return alignment >= PAGE_SIZE ? [] : [`library without 16 KB pages: ${path} (LOAD alignment 0x${alignment.toString(16)})`];
  });
}

/** Arguments: `--libs <dir>` and, to check permissions and backup, `--manifest <file>`. */
function main(args) {
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const manifest = option('--manifest');
  const libraries = option('--libs');
  if (!libraries) throw new Error('usage: check-release.js [--manifest <file>] --libs <directory>');
  const failures = [
    ...(manifest ? checkManifest(readFileSync(manifest, 'utf8'), require('./android-permissions.json')) : []),
    ...checkLibraries(libraries),
  ];
  for (const failure of failures) console.error(`release check: ${failure}`);
  return failures.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { checkManifest, checkLibraries };
