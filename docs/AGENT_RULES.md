## Project Memory (Memoria)

This project uses **Memoria** as a shared context and decision database across coding sessions and models.

### Workflow
1. **On session start:** Call `get_project_brief(project)` once to load the project overview, architecture, conventions, active decisions, and any drifted decision alerts.
2. **Before editing or refactoring files:** Call `get_code_context(project, paths, symbol?)` to see decisions, constraints, rejected alternatives, and module summaries anchored to those files.
3. **When exploring a new area:** If you map out a module's responsibility and key symbols, optionally save a concise 2–6 sentence summary via `save_module_summary`.
4. **When settling a non-obvious choice:** Call `record_decision` with clear rationale, rejected alternatives, `strength`, optional `revisitWhen`, and the tightest relevant code anchors (`symbol`, `file`, `glob`, or `project`). Pass your model/agent name in `recordedBy`.
   - Do **not** record trivial implementation choices (variable names, formatting, minor refactors).

### How to Treat Recorded Decisions (Not Dogma)
- **`hard_constraint`**: Treat as binding unless the user explicitly changes the requirement.
- **`preference`**: Strong default backed by prior reasoning. Follow it unless you have concrete evidence that a better approach exists — if so, explain the trade-off and ask/propose superseding it.
- **`historical`**: Context about how the code got here. Feel free to rethink when requirements or assumptions change.
- **`revisitWhen` / `[DRIFTED]`**: If a decision's `revisitWhen` condition is met or its anchored code has drifted, re-evaluate it instead of blindly working around it. Either re-verify (`update_decision` with `reverifyAnchors: true`) or supersede (`record_decision` with `supersedes`).
