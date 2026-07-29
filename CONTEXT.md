# Output Clarity

Output Clarity makes model output, tool progress, and final summaries visually distinct in the terminal.

## Language

**Tool display mode**:
A branch-scoped preference that controls whether tool cards are hidden, collapsed, or expanded.
It is restored when entering a branch and remains distinct from a temporary tool view change.
_Avoid_: Tool visibility, current tool view

**Temporary tool view**:
A non-persistent expansion or collapse that lasts only in the current branch visit and does not change the Tool display mode.
_Avoid_: Tool display mode, saved view
