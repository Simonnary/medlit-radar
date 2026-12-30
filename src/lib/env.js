import fs from 'node:fs';

/**
 * Parse a small .env file without external dependencies.
 * Supports comments, blank lines, `export KEY=value`, single/double quotes.
 */
export function parseDotEnv(content) {
  const out = {};
  const lines = String(content || '').replace(/^\uFEFF/, '').split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;

    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;

    const key = match[1];
    let value = match[2].trim();

    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value
        .slice(1, -1)
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
    } else if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
      value = value.slice(1, -1);
    } else {
      // Unquoted value: strip trailing inline comment introduced by " #".
      const hash = value.search(/\s+#/);
      if (hash >= 0) value = value.slice(0, hash).trim();
    }

    out[key] = value;
  }

  return out;
}

/**
 * Load .env into target (default process.env). Existing environment variables
 * are never overwritten so shell / container configuration wins.
 */
export function loadDotEnv(filePath, target = process.env) {
  if (!filePath || !fs.existsSync(filePath)) return { loaded: false, count: 0 };

  let parsed;
  try {
    parsed = parseDotEnv(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return { loaded: false, count: 0 };
  }

  let count = 0;
  for (const [key, value] of Object.entries(parsed)) {
    if (target[key] === undefined) {
      target[key] = value;
      count++;
    }
  }
  return { loaded: true, count };
}
