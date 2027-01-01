import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawnSync } from 'child_process';

type PackageLock = {
  packages?: Record<string, { version?: string }>;
};

const repoRoot = path.resolve(__dirname, '../../..');
const packageLockPath = path.join(repoRoot, 'package-lock.json');

const readPackageLock = (): PackageLock =>
  JSON.parse(fs.readFileSync(packageLockPath, 'utf8')) as PackageLock;

const getInstalledVersion = (
  packageLock: PackageLock,
  packagePath: string
): string => {
  const version = packageLock.packages?.[packagePath]?.version;
  if (!version) {
    throw new Error(`Package not found in lockfile: ${packagePath}`);
  }

  return version;
};

const parseVersion = (version: string): [number, number, number] => {
  const normalized = version.replace(/^[^\d]*/, '').split('.');
  return [
    Number.parseInt(normalized[0] ?? '0', 10),
    Number.parseInt(normalized[1] ?? '0', 10),
    Number.parseInt(normalized[2] ?? '0', 10),
  ];
};

const isGte = (actual: string, minimum: string): boolean => {
  const actualParts = parseVersion(actual);
  const minimumParts = parseVersion(minimum);

  for (let index = 0; index < 3; index += 1) {
    if (actualParts[index] > minimumParts[index]) {
      return true;
    }

    if (actualParts[index] < minimumParts[index]) {
      return false;
    }
  }

  return true;
};

describe('dependency overrides policy', () => {
  it.each([
    ['node_modules/lodash', '4.18.1'],
    ['node_modules/flatted', '3.4.2'],
    ['node_modules/path-to-regexp', '0.1.13'],
    ['node_modules/svgo', '2.8.4'],
    ['node_modules/postcss', '8.5.23'],
    ['node_modules/postcss-load-config/node_modules/yaml', '2.8.3'],
    ['node_modules/yaml', '1.10.3'],
    ['node_modules/sockjs/node_modules/uuid', '11.1.1'],
    ['node_modules/proxy-addr', '2.0.8'],
    ['node_modules/shell-quote', '1.12.0'],
    ['node_modules/@grpc/grpc-js', '1.14.6'],
    ['node_modules/compression', '1.8.2'],
    ['node_modules/source-map-js', '1.2.2'],
    ['node_modules/fast-uri', '3.1.8'],
    ['node_modules/browserslist', '4.29.3'],
    ['node_modules/baseline-browser-mapping', '2.11.29'],
    ['node_modules/colord', '2.10.0'],
    ['node_modules/postcss-selector-parser', '7.1.8'],
    ['node_modules/domutils', '4.1.0'],
    ['node_modules/js-yaml', '4.3.3'],
    ['node_modules/glob', '15.0.14'],
    ['node_modules/minimatch', '11.0.25'],
    ['node_modules/@isaacs/nonrecursive-glob-match', '1.1.11'],
    ['node_modules/qs', '6.16.1'],
    ['node_modules/follow-redirects', '1.16.2'],
    ['node_modules/sucrase', '3.35.1'],
    ['node_modules/launch-editor', '2.14.2'],
  ])('keeps %s at or above %s', (packagePath, minimumVersion) => {
    const packageLock = readPackageLock();
    const installedVersion = getInstalledVersion(packageLock, packagePath);

    expect(isGte(installedVersion, minimumVersion)).toBe(true);
  });
});

// Exercise Sucrase's project file discovery after replacing its glob dependency.
test('sucrase compiles files selected by tsconfig', () => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sucrase-project-'));
  try {
    fs.mkdirSync(path.join(projectDir, 'src'));
    fs.writeFileSync(
      path.join(projectDir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { outDir: 'out' },
        include: ['src/**/*.ts'],
      })
    );
    fs.writeFileSync(
      path.join(projectDir, 'src', 'example.ts'),
      'export const answer: number = 42;'
    );
    const cli = require.resolve('sucrase/bin/sucrase');
    const result = spawnSync(process.execPath, [cli, '-p', '.'], {
      cwd: projectDir,
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(
      fs.readFileSync(path.join(projectDir, 'out', 'src', 'example.js'), 'utf8')
    ).toContain('answer');
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

// domutils 4 and css-select 7 are ESM-only, but build tools still load them with require().
test('CommonJS build tools work with the overridden domutils and css-select', () => {
  const script = `
    const PrettyError = require('pretty-error');
    const { optimize } = require('svgo');
    const error = new PrettyError().withoutColors().render(new Error('boom'));
    const svg = optimize(
      '<svg xmlns="http://www.w3.org/2000/svg"><style>.a{fill:red}</style><path class="a" d="M0 0h1v1z"/></svg>'
    ).data;
    console.log(JSON.stringify({ error, svg }));
  `;
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  expect(result.stderr).toBe('');
  const { error, svg } = JSON.parse(result.stdout);
  expect(error).toContain('boom');
  expect(svg).toContain('style="fill:red"');
  expect(svg).not.toContain('<style>');
});

// patches/glob+*.patch restores the v7 API that Jest, Workbox and rimraf still require().
test('require("glob") keeps the callable v7 API', () => {
  const script = `
    const { promisify } = require('util');
    const glob = require('glob');
    promisify(glob)('package*.json').then((found) =>
      console.log(JSON.stringify({ found, sync: glob.sync('package*.json') }))
    );
  `;
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  expect(result.stderr).toBe('');
  const expected = ['package-lock.json', 'package.json'];
  expect(JSON.parse(result.stdout)).toEqual({
    found: expected,
    sync: expected,
  });
});
