---
name: "blind-translation"
description: "Use BEFORE adding a language or locale to an app, or when strings read as translated. Has each language written from the screen without the source string, then checked back."
---

# Blind translation

> **Local notes.** If `~/.claude/skill-notes/blind-translation.md` exists, read it before starting. It
> holds this user's own folders, project rules and examples, and where it disagrees with
> this file, it wins.

A translated string keeps the source language's clause order, connector density and
rhythm. Every word is native and the shape underneath is English, which is the thing a
native reader flinches at. The repair is to never hand the writer the English sentence.

`human-prose` says compose in the target language rather than translate. This skill is
how that survives contact with fifty keys and a deadline: the writer is given the
screen, not the sentence, and nothing about the result is trusted until it is checked.

## The rule

**The writer of a locale never sees the source string.** They see what the screen is,
what the person is about to do, and what the string has to accomplish. They write what
someone in that language would say at that moment.

The English (or whatever the product was built in) is a peer locale written the same
way, never the master the others descend from. Write that down in the repo: no locale is
the source the others are translated from.

## The loop

1. **Build the brief, once per key.** For each string: which screen, what the person
   just did, what happens when they act, the control's role (title, button, error,
   empty state), the length budget in the units the surface enforces, every variable
   with a real example value, so plural and counter forms come out right, and the words
   this product has already decided on in that language, so two screens never name one
   thing twice. Name the register: who is speaking to whom (an owner closing a till and
   a first-time visitor are different people, and the politeness level follows from
   that). This is the only thing the writers receive: the screen and the moment, never
   the sentence.
2. **Spawn one writer per language, in parallel, each a Fable agent at high effort, so no locale's phrasing leaks into another.** Give it the brief, the target language, the repo's copy rules
   (`human-prose`, the project's own copy and design docs) and nothing else. Tell it
   explicitly that no source string exists and that it must not ask for one.
3. **Collect drafts.** Each writer returns, per key: the string, a literal
   back-translation into the orchestrator's language, and one line on the register or
   grammar choice it made.
4. **Check meaning, not wording.** The orchestrator compares the back-translation with
   the brief. A mismatch means the brief was thin or the writer guessed; fix the brief
   and re-run that key rather than editing the string toward the English.
5. **Check the tells.** Run `human-prose` Final check and its `references/language-surface-forms.md` for that language over the draft:
   antithesis frames, connector scaffolding, register drift, calqued clichés, the
   dash rule for that script. A tell sends that language back to its writer.
6. **Check the fit.** Render every locale on the real surfaces and look. Japanese and
   German break row widths before they break grammar, and a clipped string is a bug
   that goes back to the writer with the length budget.
7. **Hand the user a review table.** Key, target string, back-translation, one-line
   reason. A wrong line has to be obvious without reading code.

## Pinning it so it cannot rot

A locale is only correct until the next contributor edits it. Leave a test, not a
promise: pin the known-wrong spellings of each language in a test, and scan punctuation
the language does not use. A page outside the copy guards otherwise breaks the language's
own spelling rules unseen.

Per language, pin what a native reader would catch instantly: the wrong member of a
spelling family, the space where the orthography wants a hyphen, the honorific the
product does not use, the punctuation that is foreign to the script.

## When not to use it

- **Legal, medical or safety text.** That goes to a human translator.
- **Proper nouns, brand names and units.** Those are data, not prose.

## Orchestration notes

- Keep the brief in a file, not in chat, so a re-run months later is identical.
- Record per key which brief produced it. When a string changes, the brief changes
  first and every locale is re-written from it, rather than the other locales being
  patched to match the new English.
