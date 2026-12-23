// Builds the two downloads in release/:
//   dark-pattern-scanner.mcpb  for Claude Desktop: one bundled server file, the assets, and the browser driver
//   dark-pattern-scanner.tgz   for other MCP apps, run with npx
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const pkg = JSON.parse(readFileSync('package.json', 'utf8')), manifest = JSON.parse(readFileSync('package/manifest.json', 'utf8'));
const inCode = /VERSION = '([^']+)'/.exec(readFileSync('src/paths.ts', 'utf8'))[1];
if (new Set([pkg.version, manifest.version, inCode]).size !== 1) throw new Error(`Versions differ: package.json ${pkg.version}, manifest ${manifest.version}, src/paths.ts ${inCode}`);

const stage = '.cache/bundle', out = 'release/dark-pattern-scanner.mcpb';
rmSync(stage, { recursive: true, force: true });
mkdirSync(`${stage}/server`, { recursive: true });
mkdirSync('release', { recursive: true });
rmSync('dist', { recursive: true, force: true });
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc'], { stdio: 'inherit' });
const built = await build({
  entryPoints: ['src/server.ts'], outfile: `${stage}/server/index.js`, bundle: true, platform: 'node', format: 'esm', target: 'node20',
  external: ['playwright-core'], legalComments: 'none', metafile: true,
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
// Every library compiled into the server file keeps its licence text.
const libs = [...new Set(Object.keys(built.metafile.inputs).map((f) => /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(f)?.[1]).filter(Boolean))].sort();
writeFileSync(`${stage}/THIRD-PARTY-LICENSES.md`, `# Third-party licences\n\nPlaywright's own notices are in node_modules/playwright-core.\n\n${libs.map((n) => {
  const dir = `node_modules/${n}`, file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f)), meta = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
  return `## ${n} ${meta.version} (${meta.license ?? 'see text'})\n\n${file ? readFileSync(`${dir}/${file}`, 'utf8').trim() : 'The package includes no separate licence file.'}`;
}).join('\n\n')}\n`);
cpSync('assets', `${stage}/assets`, { recursive: true });
cpSync('node_modules/playwright-core', `${stage}/node_modules/playwright-core`, { recursive: true });
for (const f of ['LICENSE', 'PRIVACY.md', 'README.md']) cpSync(f, `${stage}/${f}`);
for (const f of ['manifest.json', 'icon.png', 'screenshots']) if (existsSync(`package/${f}`)) cpSync(`package/${f}`, `${stage}/${f}`, { recursive: true }); else throw new Error(`package/${f} is missing.`);
writeFileSync(`${stage}/package.json`, JSON.stringify({
  name: pkg.name, version: pkg.version, description: pkg.description, author: pkg.author, license: pkg.license, repository: pkg.repository, homepage: pkg.homepage,
  type: 'module', private: true, bin: { [pkg.name]: 'server/index.js' }, engines: pkg.engines,
  // Carried inside the package, so that npx has nothing else to download.
  dependencies: { 'playwright-core': pkg.dependencies['playwright-core'] }, bundleDependencies: ['playwright-core'],
}, null, 2));

const mcpb = (...a) => execFileSync(process.execPath, ['node_modules/@anthropic-ai/mcpb/dist/cli/cli.js', ...a], { stdio: 'inherit' });
mcpb('validate', `${stage}/manifest.json`);
rmSync(out, { force: true });
mcpb('pack', stage, out);
console.log(`\nBuilt ${out} (${(statSync(out).size / 1048576).toFixed(1)} MB)`);

// The same files as an npm package, without the pictures that only Claude Desktop shows.
for (const f of ['screenshots', 'manifest.json', 'icon.png']) rmSync(`${stage}/${f}`, { recursive: true, force: true });
execFileSync('npm pack --silent --pack-destination ../../release', { cwd: stage, stdio: 'inherit', shell: true });
renameSync(`release/${pkg.name}-${pkg.version}.tgz`, `release/${pkg.name}.tgz`);
console.log(`Built release/${pkg.name}.tgz`);
