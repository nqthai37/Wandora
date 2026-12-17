import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Brief, section 3, line 5: keys stay in the backend. Graders search the
// deployed JavaScript for the key; this test makes sure no browser code can
// even reach it. It follows the imports of every "use client" file.
const root = join(import.meta.dirname, "..");
const src = join(root, "src");
const SECRETS = [
  "GEMINI_API_KEY",
  "AUTH_SESSION_SECRET",
  "DATABASE_URL",
  "PLAN_STORE_PATH",
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}
const all = files(src);
const text = (file: string) => readFileSync(file, "utf8");
const rel = (file: string) => relative(root, file).replaceAll("\\", "/");

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/")
    ? join(src, spec.slice(2))
    : spec.startsWith(".")
      ? resolve(dirname(from), spec)
      : null;
  if (!base) return null; // a package
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ])
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  throw new Error(`cannot resolve ${spec} from ${rel(from)}`);
}

/** Every source file a module pulls in, itself included. */
export function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const m of text(file).matchAll(
      /(?:import|export)\s[^"']*?from\s*["']([^"']+)["']|import\s*\(?\s*["']([^"']+)["']/g,
    )) {
      // "import type" is erased by TypeScript: nothing of it reaches the bundle.
      if (/^(import|export)\s+type\s/.test(m[0])) continue;
      const next = resolveImport(file, m[1] ?? m[2]);
      if (next) queue.push(next);
    }
  }
  return seen;
}

const clientEntries = all.filter((f) => /^\s*["']use client["']/.test(text(f)));

describe("browser code never reaches a key", () => {
  it("there are client components to check", () => {
    expect(clientEntries.map(rel)).toEqual(
      expect.arrayContaining(["src/app/planner.tsx", "src/app/workspace.tsx"]),
    );
  });

  it.each(clientEntries.map((f) => [rel(f), f]))(
    "%s reaches no backend-only module and reads no environment",
    (_, entry) => {
      // Pure shared code (compute_cost, so the screen shows the backend's
      // figure) may be reached; a module marked server-only may not.
      for (const file of reachable(entry)) {
        expect(
          text(file),
          `${rel(file)}, reached from ${rel(entry)}`,
        ).not.toMatch(/["']server-only["']/);
        expect(text(file), rel(file)).not.toMatch(/process\.env/);
        for (const secret of SECRETS)
          expect(text(file), rel(file)).not.toContain(secret);
        expect(text(file), rel(file)).not.toMatch(/@google\/genai/);
      }
    },
  );

  it("every file that reads a secret is backend-only", () => {
    const readers = all.filter((f) =>
      SECRETS.some((s) => text(f).includes(`process.env.${s}`)),
    );
    expect(readers.length).toBeGreaterThan(0);
    for (const file of readers) {
      expect(rel(file)).toMatch(/^src\/server\//);
      expect(text(file), rel(file)).toMatch(/^import "server-only";/);
    }
  });

  it("no variable is named to be sent to the browser", () => {
    for (const file of [...all, join(root, "next.config.ts")])
      expect(text(file), rel(file)).not.toMatch(
        /process\.env\.(NEXT_PUBLIC_|VITE_)|\b(NEXT_PUBLIC_|VITE_)\w+\s*:/,
      );
    // Definitions only: the file's comment says never to use the prefix.
    expect(text(join(root, ".env.example"))).not.toMatch(
      /^\s*(NEXT_PUBLIC_|VITE_)\w*\s*=/m,
    );
  });
});
