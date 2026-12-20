---
"@beesolve/lint-config": patch
---

`setup` writes `bun fmt --no-script --no-error-on-unmatched-pattern` as the nano-staged task for all staged files. With `.oxfmtrc.json`, `bun fmt` formats with oxfmt, which does not format `.svelte`, `.astro`, images and text files. A commit that staged only such files failed the pre-commit hook with `Expected at least one target file`. Projects set up earlier can add the flag to their `.nano-staged.json`.
