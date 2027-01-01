# Project Knowledge Map and Notes

The [V1 plan](../../roadmap/Knowledge%20Map%20and%20Notes%20V1.md) records the product decisions and the implementation sequence.

The project shows Chats and Materials in one tab row. Map and Notes each have an opt-in switch in Settings. An enabled feature adds its tab. Disabling a feature keeps its saved data.

The first header row shows the title, Update when available, Search, and project options. The second row contains the tabs. Use project options to open Context or Memory, rename the project, or delete it.

Select Search or press Command-K to expand the field in the header. Search shows a list only when the field has text other than spaces. Press Escape to clear the field. Press Escape again to collapse it. Search opens the selected chat or material. Map results select and center the item. Notes results scroll to the matching passage.

The four views share one shell. The title, tab row, divider, and options menu stay in place when the user switches tabs. Each view owns the content below the divider.
Map and Notes center the state block below the header. An up-to-date map shows its status in the body.
An empty map offers Generate map. If there are no eligible sources, the map asks the user to add content and disables the action. If an earlier run produced no cards, Generate map can process the same sources again.

Open the project document from the Notes tab. Map cards show their description and original evidence in the inspector.

Map frames group two or more visible cards. The card titles identify the members of each group.
Notes shows contents when the document has at least two headings.
Wide windows show a right rail. Narrow windows show a Contents button beside the document metadata.

## Operations

- Open Map to activate updates for the project. Local updates run after the conversation is idle. Remote background updates require separate permission for the current model and endpoint.
- Map sends a compact catalog and bounded requests for evidence. Inference links cite both topics and label the model explanation separately.
- Select Generate or Update to publish project Notes. The writer uses eligible original sources. Graph changes do not affect Notes freshness.
- Use one state for each view. The states are empty, waiting, processing, ready, and error.
- Show source counts before generation. Show reading, planning, and writing progress during Notes generation.
- Preview verified sections as they finish. Publish the entire Notes document in one write.
- Show the reason and a recovery action on failure. Keep the previous result visible below the banner.
- Keep manual generation active when the user changes tabs. Indicate the running task on its tab. Show progress or the outcome when the user returns.
- When a response reaches its token limit, split the map batch or Notes task and retry with smaller source portions.
- Report the response limit if the remaining work cannot be split. Keep all committed map batches and the previous Notes publication.
- Keep the previous accessible publication during a failed or canceled update. A revoked source can hide an affected publication.
- Open a verified source in the chat or document reader. Browser Back restores the map selection or reading position.
- Hide a connection from its inspector. The map and engine omit it. The hidden connections list lets the user restore it.
- Set a material page limit and allow selected text. An anchored book question enters Knowledge only when every anchor range is approved.

## Card selection

One click selects a card and highlights its direct connections. Cards in the selected section stay at full opacity. The board keeps its current viewport. Open the card with a double click, Enter, or the Open button. A single click switches cards when the details drawer is open. An edge opens its connection details directly.

The drawer has Content, Connections, and Sources tabs. The Back button restores the previous card and tab. Closing the drawer keeps the selected card and returns focus to it. Clicking empty space clears the selection and keeps the current viewport. The board keeps cards at every level visible.

Search and related-card navigation pan only when needed to show the card. Locate centers it. Root sections group related cards. The browser stores dragged positions for each project.

## Notes reader

Project Notes and card Notes share an open document layout. The reader uses the existing Markdown renderer for headings, code, tables, and mathematics. The outline includes document sections and rendered subsection headings. It follows the active heading and can collapse on narrow screens.

The reader numbers matching source references once per document. It checks excerpts on demand and opens the existing chat or material route. Browser Back restores the section and its local scroll offset. Refresh status and affected-section counts come from Core. Reading a published note does not start generation.

The browser fixture accepts `?document=interview` for the long interview guide and `?document=technical` for a short technical note. Add `&scope=card` or `&state=stale` to check the card reader or an update state.

## Acceptance evidence

Paths below are relative to the repository root. Several rows combine focused tests. The browser test opens the real project routes and the headless tests use a SQLite project.

| Case | Check | Result and coverage |
| --- | --- | --- |
| A1 | Core `updateKnowledgeMap.test.ts` and browser `projectKnowledge.spec.ts` | Empty map. Core records zero completions. |
| A2 | Learning `headlessUpdate.test.ts` | The incremental A-to-C test links two chats. An unchanged reopen sends zero requests. The browser test opens a project with an existing chat. |
| A3 | Core `navigation.test.ts` and browser `projectKnowledge.spec.ts` | Core verifies exact, versioned spans in the project. The browser opens the stored message and shows its verified excerpt. |
| A4 | Learning `headlessUpdate.test.ts` and browser `knowledgeMapFixture.spec.ts` | The real engine stores both verified sides and the inference origin. The inspector fixture opens both sides. |
| A5 | Learning `headlessUpdate.test.ts`, `headlessNotes.test.ts`, and `generateNotes.test.ts` | Scripted responses preserve the correction. Live model behavior is unverified. |
| A6 | Learning `generateNotes.test.ts` | Tests preserve the exact quote, leave the outcome open, and assign one primary section. |
| A7 | Learning `headlessNotes.test.ts` and browser `projectKnowledge.spec.ts` | Project Notes publish without a map. |
| A8 | Learning `headlessNotes.test.ts` | A new source marks Notes stale. A graph change alone does not change Notes freshness. |
| A9 | Browser `projectKnowledge.spec.ts`, `knowledgeMapFixture.spec.ts`, and `knowledgeNotesFixture.spec.ts` | The real project route returns to the selected card. The fixtures also verify viewport and reading-position restoration. |
| A10 | Desktop `knowledgeMapLayout.test.ts` and browser `knowledgeMapFixture.spec.ts` | Adding nodes keeps the saved positions of existing nodes. |
| A11 | Core `materialMap.test.ts`, `materialVisibility.test.ts`, `materialNotes.test.ts`, `materialChatContext.test.ts`, and `materialReconcile.test.ts` | Tests cover blocked reads, visible outputs, late responses, and loss of access after narrowing or replacing selections. The map withholds derived text even if its citation omits the withdrawn material. |
| A12 | Learning `headlessNotes.test.ts` and Core `updateKnowledgeMap.test.ts` | Final-section failure and cancellation keep the previous publication. Retry resumes from a committed checkpoint. |

The headless A-to-C case made two map requests. The engine estimated 1,302 and 1,432 input tokens. It made zero requests on an unchanged reopen. The deterministic provider test checks the expected link, correction, and evidence. Live-provider token counts, false merges, missing links, and unsupported claims need a separate model-quality run. The Map evaluator includes an alternate chat order.

The browser upgrade tests preserve existing chat data and apply the Knowledge schema. The static build tests check Learning selection, an alternate vertical, and fixture exclusion.
