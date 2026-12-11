---
description: Usta docs check — find user-facing changes on this branch that the docs do not cover yet, and fix them.
argument-hint: "[base ref, default origin/main]"
---

Run Usta's docs drift check locally, before pushing.

1. Run `node scripts/usta/docs-drift.mjs --base ${ARGUMENTS:-origin/main}`. It includes uncommitted and untracked files.
2. If it reports `OK`, say so and stop.
3. Otherwise list the findings to the user grouped by rule, then for each one:
   - `new-connector` / `undocumented`: read the diff and the source, then write or update the page in `website/docs/` (CLAUDE.md → Documentation). Use real API names only. If the change is internal and not user-facing, say so instead of writing docs.
   - `retired-tree`: move the new file's content into the matching `website/docs/` page and delete it from `docs/`.
   - `sidebar`: register the page in `website/sidebars.ts` in the matching category.
4. Rerun the check until it is clean or only deliberate exceptions remain, and summarise what changed. Do not commit.
