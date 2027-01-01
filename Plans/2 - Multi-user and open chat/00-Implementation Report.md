## Phase 0 — Put the plan into the repo — DONE (2026-12-31)

No application code was changed; nothing was built, restarted or committed.

### Built
- `00-MASTER.md`: context, decisions, findings, "How to execute this plan", Part A (shared
  specification), "Things only the user can do" and "Out of scope".
- `01-per-user-agents.md` … `10-docs-deploy-verify.md`: one file per phase, each starting with the
  "read first" line.
- `AI_Context.md`: new section "Plan 2 (in progress)" with the live-data rules.

### Deviations (with reason)
- The end-to-end "Verification" checklist is at the end of `10-docs-deploy-verify.md`, because Phase 10
  refers to it as "the checklist below".
- The text of Phase 0 is not copied into a phase file: this report replaces it. Where `00-MASTER.md` says
  "Part B", it means the phase files in this folder.
- `AI_Context.md` still pointed at the old `Plans/00-MASTER.md` and `Plans/NN-…` paths. They now point at
  the plan folders, so later sessions do not look for files that have moved.

### Verification
- The files were cut from the approved plan by a script, which then compared every non-blank source line
  with the output: only the `# PART B — Phases` heading (and Phase 0, see above) is absent.

### Notes for the next phase
- Next: Phase 1, `01-per-user-agents.md`.
- Before Phase 1 the user should commit the working tree: almost everything is untracked, so there is no
  rollback point.
