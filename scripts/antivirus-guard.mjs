import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(['node_modules', 'dist', 'build', '.git']);
const SCAN_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx', '.json', '.html']);
const CONFIG_FILES = new Set([
  'tailwind.config.js',
  'tailwind.config.cjs',
  'tailwind.config.mjs',
  'postcss.config.js',
  'postcss.config.cjs',
  'vite.config.js',
  'vite.config.ts',
  'eslint.config.js',
]);
const BANNED_FILES = new Set(['init', 'init.js', 'init.cjs', 'init.mjs']);
const SELF_REL = path.normalize('scripts/antivirus-guard.mjs');

const IOC_PATTERNS = [
  { name: 'Known dropper variable (bx)', regex: /\bvar\s+bx\s*=\s*['"]-[0-9-]+['"]/ },
  { name: 'EtherHiding / C2 RPC endpoint', regex: /eth\.blockscout\.com|1rpc\.io\/eth|eth\.drpc\.org|ethereum-rpc\.publicnode\.com|ethereum\.publicnode\.com|eth-mainnet\.public\.blastapi\.io|api\.ethplorer\.io/i },
  { name: 'Whitespace-padded hidden payload', regex: /\S[ \t]{60,}(?!\*\/)\S/ },
  { name: 'Obfuscated single-line decoder', regex: /new\s+TextDecoder\s*\(\).*Uint8Array/ },
  { name: 'Inline dynamic Function dropper', regex: /\batob\s*\(.*new\s+Function\s*\(/ },
];

const findings = [];

function addFinding(file, line, reason) {
  findings.push({ file, line, reason });
}

function checkPackageJson(fullPath, relPath) {
  try {
    const pkg = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    const scripts = pkg.scripts || {};
    for (const [key, val] of Object.entries(scripts)) {
      if (typeof val === 'string' && /\bnode\s+init(\.(js|cjs|mjs))?\b/.test(val)) {
        addFinding(relPath, 1, `Script "${key}" executes "node init"`);
      }
    }
  } catch (err) {
    addFinding(relPath, 1, `Failed to parse package.json: ${err.message}`);
  }
}

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) {
        walk(path.join(dir, entry.name));
      }
      continue;
    }

    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full);
    if (path.normalize(rel) === SELF_REL) continue;

    if (BANNED_FILES.has(entry.name)) {
      addFinding(rel, 1, `Banned dropper file "${entry.name}" exists`);
      continue;
    }

    if (entry.name === 'package.json') {
      checkPackageJson(full, rel);
    }

    const ext = path.extname(entry.name).toLowerCase();
    if (!SCAN_EXTS.has(ext)) continue;

    const content = fs.readFileSync(full, 'utf8');
    const lines = content.split(/\r?\n/);

    if (CONFIG_FILES.has(entry.name) && /createRequire\s*\(/.test(content)) {
      addFinding(rel, 1, 'Suspicious createRequire(...) injected into config file');
    }

    lines.forEach((lineText, idx) => {
      const lineNum = idx + 1;
      for (const { name, regex } of IOC_PATTERNS) {
        if (regex.test(lineText)) {
          addFinding(rel, lineNum, name);
        }
      }
      const isMinifiedAsset = rel.replace(/\\/g, '/').startsWith('public/assets/') || entry.name.endsWith('.min.js');
      if (lineText.length > 2000 && ext !== '.json' && !isMinifiedAsset) {
        addFinding(rel, lineNum, `Abnormally long single line (${lineText.length} chars) — possible obfuscated payload`);
      }
    });
  }
}

walk(ROOT);

if (findings.length > 0) {
  console.error('\n[ANTIVIRUS GUARD] BLOCKED: Malicious or suspicious payload detected!\n');
  for (const f of findings) {
    console.error(`  - ${f.file}:${f.line} -> ${f.reason}`);
  }
  console.error('\nRemove the malicious code/file before running, committing, or pushing.\n');
  process.exit(1);
}

console.log('[ANTIVIRUS GUARD] Clean: no injected payloads or suspicious scripts found.');
