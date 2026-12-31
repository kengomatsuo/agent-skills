#!/usr/bin/env bun
// Checks skill folders against Anthropic's skill authoring rules.
// Source: platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
// Usage: bun skill-lint.ts <skills-dir-or-skill-dir>... ; exit 1 on any error.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, dirname, resolve, isAbsolute } from "node:path";

type Finding = { level: "error" | "warn"; file: string; msg: string };
const findings: Finding[] = [];
const err = (file: string, msg: string) => findings.push({ level: "error", file, msg });
const warn = (file: string, msg: string) => findings.push({ level: "warn", file, msg });

function isInside(dir: string, path: string): boolean {
  const way = relative(dir, path);
  return way !== "" && !way.startsWith("..") && !isAbsolute(way);
}

function skillDirs(arg: string): string[] {
  if (existsSync(join(arg, "SKILL.md"))) return [arg];
  return readdirSync(arg)
    .map((d) => join(arg, d))
    .filter((d) => statSync(d).isDirectory() && existsSync(join(d, "SKILL.md")));
}

function walkMd(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkMd(p));
    else if (e.name.endsWith(".md")) out.push(p);
  }
  return out;
}

// Relative .md links that resolve inside the skill folder.
function localLinks(file: string, root: string): string[] {
  const text = readFileSync(file, "utf8");
  const links = new Set<string>();
  for (const m of text.matchAll(/\]\(([^)#\s]+\.md)(#[^)]*)?\)|`([\w./-]+\.md)`/g)) {
    const target = m[1] ?? m[3];
    if (!target || /^[a-z]+:/.test(target) || target.startsWith("~") || target.startsWith("/")) continue;
    // Authors write paths relative to the file or to the skill root
    for (const base of [dirname(file), root]) {
      const abs = resolve(base, target);
      if (isInside(root, abs) && existsSync(abs)) { links.add(abs); break; }
    }
  }
  return [...links];
}

// Real YAML parse: an unquoted ": " in a description breaks the whole frontmatter
function frontmatter(text: string): Record<string, unknown> | null {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  if (!m) return {};
  try {
    return (Bun.YAML.parse(m[1]) as Record<string, unknown>) ?? {};
  } catch {
    return null;
  }
}

// Claude Code ignores a misspelled field without an error (code.claude.com/docs/en/skills)
const CLAUDE_CODE_FIELDS = new Set([
  "name", "description", "when_to_use", "argument-hint", "arguments", "disable-model-invocation",
  "user-invocable", "allowed-tools", "disallowed-tools", "model", "effort", "context", "agent",
  "background", "hooks", "paths", "shell", "metadata", "license", "compatibility",
]);

function lintSkill(dir: string) {
  const root = resolve(dir);
  const skillMd = join(root, "SKILL.md");
  const rel = (p: string) => relative(process.cwd(), p);
  const text = readFileSync(skillMd, "utf8");
  const parsed = frontmatter(text);
  if (parsed === null) err(rel(skillMd), "frontmatter is not valid YAML (quote values that contain \": \")");
  const raw = parsed ?? {};
  const fm = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v ?? "")]));
  const fmEnd = text.match(/^---\n[\s\S]*?\n---\n?/)?.[0] ?? "";
  const body = text.slice(fmEnd.length);
  // Claude Code reads frontmatter only when `---` is the file's first line (code.claude.com/docs/en/skills)
  if (!fmEnd && /^\s*---/.test(text)) err(rel(skillMd), "frontmatter does not start on line 1, so Claude Code reads it as body");
  // Claude Code drops a metadata value that is not a map
  if ("metadata" in raw && (typeof raw.metadata !== "object" || raw.metadata === null || Array.isArray(raw.metadata)))
    err(rel(skillMd), "metadata is not a map; Claude Code drops it");

  // Frontmatter rules
  if (!fm.name) err(rel(skillMd), "frontmatter has no name");
  else {
    if (!/^[a-z0-9-]{1,64}$/.test(fm.name)) err(rel(skillMd), `name "${fm.name}" is not lowercase-hyphen, max 64`);
    if (/anthropic|claude/.test(fm.name)) err(rel(skillMd), `name "${fm.name}" uses a reserved word`);
  }
  const desc = fm.description ?? "";
  if (!desc) err(rel(skillMd), "frontmatter has no description");
  // every call carries every description: 250 chars keeps the listing small (2026-10-31)
  if (desc.length > 250) err(rel(skillMd), `description is ${desc.length} chars, max 250`);
  if (fm.when_to_use) err(rel(skillMd), "when_to_use adds to the listing every call pays for; put the trigger in the description");
  // an incident note is history, kept in docs, never in the loaded skill
  if (/[Oo]wner,? 20\d\d-\d\d-\d\d/.test(body)) err(rel(skillMd), "body holds a dated owner note; move it to docs");
  if (/\b(I can|I will|I'll|I help|you can use|lets you)\b/i.test(desc))
    err(rel(skillMd), "description is not third person (I can / you can use)");
  if (/<[a-z][^>]*>/i.test(desc)) err(rel(skillMd), "description contains an XML tag");
  else if (/[<>]/.test(desc)) warn(rel(skillMd), "description holds < or >, which Claude Code shows as &lt; / &gt;; use [square brackets]");
  const unknown = Object.keys(fm).filter((k) => !CLAUDE_CODE_FIELDS.has(k));
  if (unknown.length) err(rel(skillMd), `unknown frontmatter field ${unknown.join(", ")}; Claude Code ignores it silently`);
  if ((fm.compatibility ?? "").length > 500) err(rel(skillMd), "compatibility is over 500 chars");

  // Size: body under 500 lines
  const bodyLines = body.split("\n").length;
  if (bodyLines > 500) err(rel(skillMd), `body is ${bodyLines} lines, max 500; move detail to reference files`);

  // Reference files: TOC over 100 lines, one level deep
  const direct = new Set(localLinks(skillMd, root));
  // A folder linked from SKILL.md (`research/sources/`) makes every file in it direct
  const dirs = [...readFileSync(skillMd, "utf8").matchAll(/[`(]([\w./-]+\/)[`)]/g)]
    .map((m) => resolve(root, m[1]))
    .filter((d) => isInside(root, d) && existsSync(d) && statSync(d).isDirectory());
  for (const f of walkMd(root)) {
    if (f === skillMd) continue;
    const lines = readFileSync(f, "utf8").split("\n");
    if (lines.length > 100) {
      const head = lines.slice(0, 30).join("\n");
      if (!/^#{1,3}\s*(Contents|Table of contents)\b/im.test(head))
        err(rel(f), `${lines.length} lines with no "## Contents" list in the first 30 lines`);
    }
    for (const target of localLinks(f, root)) {
      if (target !== skillMd && !direct.has(target) && !dirs.some((d) => isInside(d, target)))
        err(rel(f), `links ${relative(root, target)}, which SKILL.md does not link directly (nested reference)`);
    }
  }

  // Windows paths break on Unix: scripts\\run.py, reference\\guide.md
  const winPath = body.match(/\b(?:scripts|reference|references|assets|examples)\\[\w.-]+/);
  if (winPath) warn(rel(skillMd), `backslash path "${winPath[0]}"; use forward slashes`);

  // Claude Code replaces $0-$9 and $ARGUMENTS in SKILL.md with the call's arguments
  // (code.claude.com/docs/en/skills, "Available string substitutions"). Measured on 2.1.331
  // with arguments "foo bar": `{ $0.animation }`, `($0.20)` and `US$0` all arrived with "foo"
  // in place of $0; `$129` and `a$1b` stayed. The documented `\$0` escape works with arguments
  // but keeps its backslash when the skill is called with none, so a rewording is the fix.
  if (!fm["argument-hint"] && !fm.arguments) {
    const bodyStart = text.slice(0, fmEnd.length).split("\n").length - 1;
    body.split("\n").forEach((line, i) => {
      const m = line.match(/(?<!\\)(\$\d)(?!\w)|\$ARGUMENTS\b/);
      if (m) warn(`${rel(skillMd)}:${bodyStart + i + 1}`,
        `"${m[1] ?? "$ARGUMENTS"}" is replaced by an argument when the skill is called with one; reword it (a named closure parameter, "5 USD")`);
    });
  }

  // Shouting in the body (warn): emphasis stops carrying information when frequent
  const caps = body.match(/\b(MUST|NEVER|ALWAYS|CRITICAL|IMPORTANT)\b/g)?.length ?? 0;
  if (caps > 8) warn(rel(skillMd), `${caps} capitalised MUST/NEVER/ALWAYS/CRITICAL/IMPORTANT in the body`);
}

const args = process.argv.slice(2);
if (!args.length) { console.error("usage: bun skill-lint.ts <skills-dir>..."); process.exit(2); }
for (const a of args) for (const d of skillDirs(a)) lintSkill(d);
for (const f of findings) console.log(`${f.level.padEnd(5)} ${f.file}: ${f.msg}`);
const errors = findings.filter((f) => f.level === "error").length;
console.log(`${errors} errors, ${findings.length - errors} warnings`);
process.exit(errors ? 1 : 0);
