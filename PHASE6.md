# Concept maps · Phase 6

Open **Insert → Concept map** in a room, or open **Board options → Concept map**. Choose Preview map, inspect the layout, then Apply to board. Select **Insert → Link** for the resulting figure to place a live reference in the notes. **Figures → Edit map** opens the current map as editable source. Use Enlarge to inspect a wide preview on a phone.

## Example

```concept-map
map Energy in a meadow
sun = Sunlight
grass = Grass
rabbit = Rabbit
mouse = Field mouse
fox = Fox

sun -> grass
grass -> rabbit
grass -> mouse
rabbit -> fox
mouse -> fox
```

A closed Markdown fence labelled exactly `concept-map` provides a preview button for joined editors and owners. The block remains text and never applies itself. A fence opens a new draft, not a two-way binding. Updating a figure does not rewrite lesson notes or the original fence. Other languages and unclosed fences do not offer this action.

## Grammar

- The first nonempty line is `map Title`. Each subsequent nonempty line is either `id = Label` or `source -> destination`.
- Up to 24 nodes, 48 unique directed edges, 96 lines, 100 UTF-16 units per line and 8 KiB UTF-8 total. A map needs at least one concept.
- Case-sensitive IDs use an ASCII letter followed by up to 19 ASCII letters, digits or underscores. Keep IDs stable when changing labels. References can precede declarations. Duplicate IDs and relationships, missing endpoints and self-loops are errors. Multi-node cycles and disconnected components are allowed.
- Titles and labels begin with a letter or digit. Use up to 48 UTF-16 units of Unicode letters, combining marks, digits, spaces, commas, apostrophes or hyphens. Gujarati labels work with the existing font. No HTML, link syntax, expressions, styles, embedded scripts, resource loading or imports. Input is never evaluated.
- Diagnostics refer to lines within the map, starting at one. Select line highlights the reported source. The total byte limit is reported on line one.

## Applying and regenerating

Preview sends the source only to the current StudySync backend. It produces a short-lived, single-use candidate scoped to one socket and room. Another preview on that socket supersedes it. Apply checks membership, current write permissions, the preview ticket, its two-minute lifetime and the room-wide figure version. Persistence uses the existing figure and board version checks, storage budget and actor-scoped undo. A client cannot supply its own prepared graph. Preview does not write to the board.

Generated nodes carry a source ID and a room-figure node UUID. Existing source IDs retain UUIDs and coordinates. Existing ordered pairs retain edge UUIDs. The figure UUID remains stable, keeping linked notes and doubts attached. An omitted source ID removes that node and its edges. Changing an ID counts as removing and adding. The preview lists removed IDs. Add nodes through Edit map. Existing graph controls can move, relabel, connect and disconnect nodes. The editor serializes the current graph on reopen. Formatting and blank lines are normalized.

Layout assigns columns by breadth-first traversal from roots, then unvisited components in declaration order. Each ID is visited once. Each column stacks in source order. New nodes shift down to avoid retained positions in the same map. New maps start below existing graph nodes. Freehand strokes and ordinary figures are never converted. Dense links may cross and a new map can overlap raw strokes. Use the existing move and fit controls to adjust. Layout is deterministic for the same source and room state. UUIDs for newly created objects are random.

A concurrent figure edit disables Apply, even if it changed another figure. Load latest map replaces the local draft after confirmation when edited. Keep as new figure preserves the text for another preview without overwriting the latest map. A disconnected or expired preview requires another preview. If an acknowledgement is lost, inspect the figure list before retrying. Unapplied editor drafts are temporary and are not recovered after a browser reload. Existing notes continue to use their own recovery mechanism.

## Compatibility

No new packages, environment settings, migration or provider keys. Existing rooms and figures are read unchanged. Only figures marked as concept maps use this grammar. Keep the Phase 5 single persistent Node server requirement and production release hold. Older clients should be refreshed with the matching frontend before editing new maps. No AI functionality is included.
