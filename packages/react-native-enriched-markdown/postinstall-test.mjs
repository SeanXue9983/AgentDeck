// Run with `node --test postinstall-test.mjs`. Named *-test.mjs on purpose: `node --test`
// finds it by default, while vitest (which cannot run node:test files) does not collect it.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VENDOR_SCRIPTS = ['vendor-grammars', 'vendor-ratex'];

// postinstall.mjs resolves its sibling vendor scripts relative to its own file, so a
// scratch copy of it next to stub siblings shows which of them an install would run.
// The stubs only record their argv; nothing is downloaded.
function runPostinstall({ platform, packageJson, env = {} }) {
  const root = mkdtempSync(path.join(tmpdir(), 'enriched-markdown-postinstall-'));
  try {
    const pkg = path.join(root, 'node_modules', 'react-native-enriched-markdown');
    const app = path.join(root, 'app');
    mkdirSync(path.join(pkg, 'cpp', 'highlight'), { recursive: true });
    mkdirSync(app);
    copyFileSync(path.join(HERE, 'postinstall.mjs'), path.join(pkg, 'postinstall.mjs'));
    for (const name of VENDOR_SCRIPTS) {
      writeFileSync(
        path.join(pkg, `${name}.mjs`),
        "import { writeFileSync } from 'node:fs';\n" +
          `writeFileSync(${JSON.stringify(path.join(root, `${name}.ran`))}, process.argv.slice(2).join(' '));\n`,
      );
    }
    writeFileSync(path.join(pkg, 'cpp', 'highlight', 'grammar-versions.json'), '{}');
    writeFileSync(path.join(pkg, 'ratex-version.json'), '{}');
    writeFileSync(path.join(app, 'package.json'), JSON.stringify(packageJson));

    // postinstall.mjs reads the platform of its own process, so fake it in the child.
    // These builtins pick their Windows behaviour at load time: load them for real first.
    const preload = path.join(root, 'platform.cjs');
    writeFileSync(
      preload,
      "require('node:path'); require('node:child_process');\n" +
        `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });\n`,
    );

    const result = spawnSync(process.execPath, ['-r', preload, path.join(pkg, 'postinstall.mjs')], {
      cwd: app,
      env: {
        ...process.env,
        INIT_CWD: app,
        PASEO_FDROID_BUILD: '',
        ENRICHED_MARKDOWN_ENABLE_CODE_HIGHLIGHT: '',
        ENRICHED_MARKDOWN_ENABLE_MATH: '',
        ...env,
      },
      encoding: 'utf8',
    });
    const ran = Object.fromEntries(
      VENDOR_SCRIPTS.map((name) => {
        const file = path.join(root, `${name}.ran`);
        return [name, existsSync(file) ? readFileSync(file, 'utf8') : null];
      }),
    );
    return { status: result.status, output: result.stdout + result.stderr, ran };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('macOS restores RaTeX alongside the grammars', () => {
  const r = runPostinstall({ platform: 'darwin', packageJson: { name: 'app' } });
  assert.equal(r.status, 0, r.output);
  assert.match(r.ran['vendor-grammars'], /--from-npm/);
  assert.match(r.ran['vendor-ratex'], /^--manifest .*ratex-version\.json --output .*[/\\]ios[/\\]vendor$/);
  assert.doesNotMatch(r.output, /WARNING|failed/);
});

test('macOS still skips RaTeX for an F-Droid build', () => {
  const r = runPostinstall({ platform: 'darwin', packageJson: { name: 'app' }, env: { PASEO_FDROID_BUILD: '1' } });
  assert.equal(r.status, 0, r.output);
  assert.equal(r.ran['vendor-ratex'], null);
  assert.match(r.output, /F-Droid build \(PASEO_FDROID_BUILD=1\); skipping RaTeX iOS assets/);
});

for (const platform of ['win32', 'linux']) {
  test(`${platform} skips RaTeX but still vendors the grammars`, () => {
    const r = runPostinstall({ platform, packageJson: { name: 'app' } });
    assert.equal(r.status, 0, r.output);
    assert.match(r.ran['vendor-grammars'], /--from-npm/);
    assert.equal(r.ran['vendor-ratex'], null);
    assert.match(r.output, new RegExp(`${platform} host; skipping RaTeX iOS assets`));
    assert.match(r.output, /postinstall complete\./);
    assert.doesNotMatch(r.output, /WARNING|failed/);
  });

  test(`${platform} skips RaTeX even when the app opts in explicitly`, () => {
    const r = runPostinstall({
      platform,
      packageJson: { name: 'app', 'enriched-markdown': { enableMath: true } },
    });
    assert.equal(r.status, 0, r.output);
    assert.equal(r.ran['vendor-ratex'], null);
    assert.match(r.output, /skipping RaTeX iOS assets/);
  });
}
