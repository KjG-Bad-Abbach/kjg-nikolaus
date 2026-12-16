// Run in the final image so build-only packages are not counted as shipped.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const packages = new Set();
function visit(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) visit(file);
    else if (entry.name === 'package.json' && /\/node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(file)) {
      const { name, version, license } = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (name && version) packages.add(`${name}@${version}\t${JSON.stringify(license ?? 'unknown')}`);
    }
  }
}
for (const root of process.argv.slice(2)) visit(root);
const osPackages = fs.existsSync('/etc/alpine-release')
  ? execFileSync('apk', ['info', '-v'], { encoding: 'utf8' })
  : execFileSync('dpkg-query', ['-W'], { encoding: 'utf8' });
fs.writeFileSync('/usr/share/IMAGE-INVENTORY.txt',
  `Node ${process.version}\n\nOS packages\n${osPackages}\nNode packages\n${[...packages].sort().join('\n')}\n`);
