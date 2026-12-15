---
name: refactor
description: "Rebuilds code shape from the root: delete, extract, rename, move, split, deduplicate. Use before cleaning up or simplifying existing code."
user-invocable: true
---

# A refactor rebuilds the shape from its root

> **Local notes.** If `~/.claude/skill-notes/refactor.md` exists, read it before starting. It
> holds this user's own folders, project rules and examples, and where it disagrees with
> this file, it wins.

Two rules decide almost every question here.

**The plan says what is deleted, then what replaces it.** A plan that keeps the old shape and
adds to it (a new field beside the old one, a rename on screen only, a layer on top) is a
patch, not a refactor. A shape built wrong is rebuilt, judged against how mature open-source
code builds the same thing.

**A change that reaches the whole repo (a rename, a convention, a migration) is done whole,
by codemod, and the report names the file count.** One nobody asked for that changes what
users see or a public contract is proposed first. A codebase that mixes two conventions ends
with one.

## Before

1. **`blast-radius`.** A refactor is where "it looked local" goes wrong most often — a
   rename hits string literals, RPC names, policy definitions and generated types that no
   compiler checks.
2. **Establish the behaviour you are preserving.** Where a test already pins it, run it and
   record the numbers. Where none does, write it first — a refactor with no test is a
   rewrite with optimism. `blind-audit` is the method when the subsystem is large.
3. **Read the neighbours.** The sibling screen for UI; for anything else, the sibling module
   that does the same job. A shape the code repeats is the target only when it is sound; a
   weak one is replaced everywhere it appears.

## During

- Move in steps that keep the tree green. Extract, run. Rename, run. Delete, run.
- Identifiers stay **English**, whatever language the UI speaks. Table, column, function,
  variable, type, prop, token, route segment, test name. Only strings a user reads are
  localised.
- Delete the old path in the same change once nothing reaches it. A refactor that leaves
  both shapes standing has doubled the surface, not simplified it.
- The code explains itself, and JSDoc documents the contract (`debt-review`,
  [its JSDoc convention](../debt-review/references/jsdoc.md)). An inline comment stays only for
  a hazard no name can carry. A name that needs many words belongs to a thing that does too
  much.
- The scope is what was asked: a sweep or a rebuild covers the whole codebase, found by
  measurement, and everything found is fixed. The
  catalogue of signals, the equivalence traps and the TypeScript, Python and React examples
  are in [references/simplification.md](references/simplification.md).
- Understand before removing: what calls it, which test pins it, what `git blame` says. A guard
  with no known reason stays until you find one.
- A change that would touch more than 500 lines by hand gets a codemod or AST transform.
- Values keep coming from tokens and config. A refactor is not the moment a literal
  appears.

## Not a refactor

| Looks like one | Actually |
|---|---|
| "Simplifying" a guard that was load-bearing | a behaviour change — find why the guard exists first |
| Replacing a hand-rolled thing with a library | a dependency decision — `prior-art` first |
| Deleting an unused export | check `blast-radius` question 1 for string callers before believing "unused" |
| Renaming to a convention this repo does not use | a whole-repo change, done whole |

## After

- The checks that cover the touched files pass, with no test edited to pass; the full gate runs at ship (the project's own ship check).
- Every output that changed is one you meant to change, and the report names it.
- The commit subject says what the shape now is: `Move scanCue to scan-dedup, which imports
  nothing`.

Revert a step when a test needed editing to pass, the result reads harder than the original,
or error handling went missing. Not every attempt succeeds.

**Target shape:** in a client-and-server app built on the house stack, a refactor moves code toward the five units in ~/claude-house-rules/docs/creation-pattern.md; elsewhere name the project's own units and keep one concept per unit. Name the unit each moved piece becomes.
