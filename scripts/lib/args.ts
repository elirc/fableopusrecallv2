// Tiny CLI flag parser: `--name value`, `--name=value`, boolean `--flag`. Unknown flags throw.

export type ArgSpec = { string?: readonly string[]; boolean?: readonly string[] };
export type ParsedArgs = { strings: Record<string, string | undefined>; flags: Record<string, boolean>; positionals: string[] };

export function parseArgs(argv: string[], spec: ArgSpec): ParsedArgs {
  const stringNames = new Set(spec.string ?? []);
  const booleanNames = new Set(spec.boolean ?? []);
  const strings: Record<string, string | undefined> = {};
  const flags: Record<string, boolean> = Object.fromEntries([...booleanNames].map((n) => [n, false]));
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") continue; // pnpm may forward a bare separator
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    const name = token.slice(2, eq === -1 ? undefined : eq);
    const inline = eq === -1 ? undefined : token.slice(eq + 1);
    if (booleanNames.has(name)) {
      if (inline !== undefined && inline !== "true" && inline !== "false") throw new Error(`--${name} takes no value`);
      flags[name] = inline !== "false";
    } else if (stringNames.has(name)) {
      const value = inline ?? argv[++i];
      if (value === undefined || (inline === undefined && value.startsWith("--"))) throw new Error(`--${name} needs a value`);
      strings[name] = value;
    } else {
      const known = [...stringNames].map((n) => `--${n} <value>`).concat([...booleanNames].map((n) => `--${n}`));
      throw new Error(`unknown flag --${name}. Known: ${known.join(", ")}`);
    }
  }
  return { strings, flags, positionals };
}

/** Parses a comma list and checks each entry against the allowed values (order preserved, deduped). */
export function parseList<T extends string>(value: string | undefined, allowed: readonly T[], fallback: readonly T[]): T[] {
  if (!value) return [...fallback];
  const items = [...new Set(value.split(",").map((s) => s.trim()).filter(Boolean))];
  for (const item of items) {
    if (!allowed.includes(item as T)) throw new Error(`unknown value "${item}"; expected one of ${allowed.join(", ")}`);
  }
  if (items.length === 0) throw new Error(`empty list; expected one of ${allowed.join(", ")}`);
  return items as T[];
}
