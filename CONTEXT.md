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

**Status lifecycle**:
The visible terminal phase derived from session, model, and tool events for the active turn.
It resets on session navigation and settles only after terminal agent completion.
_Avoid_: Status widget, event status

**Status line selection**:
The persisted OMP-native set and placement of segments rendered in the editor status line.
The plugin edits it through `/status-line` and projects changes into the live status line.
_Avoid_: Status lifecycle, status widget

**Response label**:
The single standalone `[MODEL]` or `[FINAL]` heading that classifies one model response as progress or completion.
_Avoid_: Status label, message prefix

**Final highlight**:
The themed deep background and surrounding spacing applied to a finalized assistant message containing a standalone `[FINAL]` Response label outside code.
_Avoid_: Final status, summary copy

**Theme installation**:
Atomic replacement of the optional theme file in the active OMP profile after staged OMP validation when UI services are available.
The ownership record is persisted separately; persistence failure triggers rollback of the theme file.
Installation adopts identical content, upgrades only content matching the ownership record, and refuses user-modified or unrelated same-name themes.
_Avoid_: Theme activation, plugin installation
