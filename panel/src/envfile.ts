// Output formats for an env, and parsing pasted .env text.

/** For Docker Compose `env_file: format: raw` — values are taken literally, one per line. */
export function toRaw(env: Record<string, string>): string {
  const multi = Object.entries(env).filter(([, v]) => /[\r\n]/.test(v)).map(([k]) => k);
  if (multi.length) throw new FormatError(`multi-line values can't go in a raw env file: ${multi.join(", ")}`);
  return Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join("");
}

/** For `eval`/`source` in a shell: export KEY='value' with single quotes escaped. */
export function toShell(env: Record<string, string>): string {
  return Object.entries(env).map(([k, v]) => `export ${k}='${v.replace(/'/g, `'\\''`)}'\n`).join("");
}

export class FormatError extends Error {}

/** Parse pasted .env text: KEY=value, optional `export `, quotes, # comments. */
export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) throw new FormatError(`line ${i + 1}: expected KEY=value`);
    const key = m[1]!;
    let v = m[2]!;
    const q = v[0];
    if (q === '"' || q === "'") {
      // Quoted values may span lines until the closing quote.
      let buf = v.slice(1);
      while (!endsWithQuote(buf, q)) {
        if (++i >= lines.length) throw new FormatError(`${key}: missing closing ${q}`);
        buf += "\n" + lines[i];
      }
      v = buf.replace(new RegExp(`${q}\\s*(#.*)?$`), "");
      if (q === '"') v = v.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    } else {
      v = v.replace(/\s+#.*$/, "").trim();
    }
    out[key] = v;
  }
  return out;
}

function endsWithQuote(s: string, q: string): boolean {
  const m = s.match(new RegExp(`(\\\\*)${q}\\s*(#.*)?$`));
  return !!m && m[1]!.length % 2 === 0;
}
