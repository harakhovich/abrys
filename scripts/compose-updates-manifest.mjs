// Composes the `latest.json` update manifest for a desktop release (ADR-026 D1, D5, D8).
//
// Inputs (environment):
//   APP_VERSION             semver version of the build, e.g. 2026.1218.421
//   BUILD_DATE              UTC date of the build, e.g. 2026-12-18
//   COMMIT_SHA              commit the build was made from
//   MANIFEST_URL_PREFIX     release asset base, e.g. https://github.com/OWNER/REPO/releases/download/v2026.1218.421
//   DARWIN_AARCH64_SIG      path to the .app.tar.gz.sig (minisign, Ed25519)
//   DARWIN_X86_64_SIG       optional; when set, a darwin-x86_64 entry is added
//   MLDSA_SIG_PATH          path to the .app.tar.gz.mldsa.sig (ML-DSA-65, lattice gate)
//   DARWIN_ARTIFACT_NAME    shared archive file name, e.g. Abrys.app.tar.gz
//
// Writes latest.json next to the signatures (or to MANIFEST_OUT when set).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

function readSignature(path) {
  return readFileSync(path, 'utf8').trim();
}

const version = requireEnv('APP_VERSION');
const buildDate = requireEnv('BUILD_DATE');
const commit = requireEnv('COMMIT_SHA');
const prefix = requireEnv('MANIFEST_URL_PREFIX');
const darwinArtifact = requireEnv('DARWIN_ARTIFACT_NAME');
const aarch64Sig = readSignature(requireEnv('DARWIN_AARCH64_SIG'));
const mldsaSig = readFileSync(requireEnv('MLDSA_SIG_PATH')).toString('base64');
const url = `${prefix}/${encodeURIComponent(darwinArtifact)}`;

const platforms = {
  'darwin-aarch64': { signature: aarch64Sig, mldsa_signature: mldsaSig, url },
};
if (process.env.DARWIN_X86_64_SIG) {
  platforms['darwin-x86_64'] = { signature: readSignature(process.env.DARWIN_X86_64_SIG), mldsa_signature: mldsaSig, url };
}

const manifest = {
  version,
  pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  build_date: buildDate,
  commit,
  notes: `Abrys build ${version} (${commit.slice(0, 7)})`,
  platforms,
};

const outPath = process.env.MANIFEST_OUT ?? join(dirname(requireEnv('DARWIN_AARCH64_SIG')), 'latest.json');
writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Wrote ${outPath} for version ${version}`);
