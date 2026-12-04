const fs = require('node:fs');
const path = require('node:path');

// Strapi's Vite version has no build.license option. Collect rendered modules,
// not the lockfile, which also includes tools that never reach the browser.
module.exports = (config) => ({
  ...config,
  plugins: [...(config.plugins || []), {
    name: 'admin-bundle-notices',
    generateBundle(_, bundle) {
      const packages = new Map();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const moduleId of Object.keys(chunk.modules)) {
          const match = moduleId.replaceAll('\\', '/').replace(/^\0/, '').match(
            /^(.*\/node_modules\/(?:@[^/]+\/)?[^/?]+)\//
          );
          if (!match) continue;
          const root = match[1];
          if (packages.has(root) || !fs.existsSync(path.join(root, 'package.json'))) continue;
          const { name, version, license } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
          const files = fs.readdirSync(root, { withFileTypes: true })
            .filter(f => f.isFile() && /^(licen[cs]e|copying|notice)([.-]|$)/i.test(f.name));
          const texts = files.map(f => fs.readFileSync(path.join(root, f.name), 'utf8'));
          if (!texts.length) this.warn(`Check missing license text for ${name}@${version}`);
          packages.set(root, `${name}@${version} (${license || 'unknown'})\n${texts.join('\n')}`);
        }
      }
      this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt',
        source: [...new Set(packages.values())].sort().join('\n\n') });
    },
  }],
});
