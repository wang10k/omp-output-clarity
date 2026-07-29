# omp-output-clarity

Makes OMP model output, tool progress, and final summaries visually distinct in the terminal.

## Install

Install the package after it is published to npm:

```sh
omp plugin install omp-output-clarity
```

Install directly from a local checkout while developing:

```sh
omp plugin link /path/to/omp-output-clarity
```

Restart OMP after installing or upgrading the plugin.

The plugin works with the active OMP theme and does not overwrite global settings.

## What it changes

- Injects stable `[MODEL]` and `[FINAL]` response labels into each model turn.
- Shows `[READY]`, `[PROCESS]`, `[MODEL]`, `[TOOLS]`, `[DONE]`, `[STOP]`, and `[ERROR]` states above the editor.
- Highlights the model's original final response in place instead of creating a duplicate summary.
- Collapses tool cards by default and supports fully hiding them without affecting execution or session data.
- Persists one hidden, collapsed, or expanded mode per session branch; Ctrl+O changes the current view temporarily without changing that mode.

## Commands

```text
/tools-view hidden
/tools-view collapsed
/tools-view expanded
/output-clarity-theme
```

`/tools-view hidden` removes tool parameter and output cards from the terminal transcript.
Tool execution, model context, errors, and session data are unchanged.
Use `/tools-view collapsed` or `/tools-view expanded` to show all current and historical cards again.
Explicit commands accept only `hidden`, `collapsed`, or `expanded`; invalid values fail without changing the saved mode.

`/output-clarity-theme` installs and activates the optional high-contrast theme for the current run.
To keep it as the dark-terminal theme, run:

```sh
omp config set theme.dark output-clarity
```

## Uninstall

```sh
omp plugin uninstall omp-output-clarity
```

The optional theme is intentionally left in the active OMP profile so uninstalling the plugin never deletes user files.
Remove `<agent-dir>/themes/output-clarity.json` manually if it is no longer needed, and select another theme first if it is active.
