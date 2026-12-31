# Project Knowledge Map and Notes

The [V1 plan](../../roadmap/Knowledge%20Map%20and%20Notes%20V1.md) records the product decisions and the implementation sequence.

The project shows Chats, Materials, Map, and Notes in one tab row. The header shows the project title above the tabs. The tab row has the project options menu.
Map and Notes also show Search and Update in that row. Search expands toward the tabs.
Map results select and center the item. Notes results scroll to the matching passage.
Use this menu to open Context or Memory, rename the project, or delete it.

The four views share one full-width shell. The project title and the tab row stay in place when the user switches tabs. Each view owns only the content below the tab row. The Map and Notes views show an Update action in the tab row.

Open project Notes from the Notes tab. To read Card Notes, select Read notes in the map inspector.
Back to map restores the inspector and viewport when you opened Card Notes from the map.

Map frames group two or more visible cards. The card titles identify the members of each group.
Notes shows contents when the document has at least two headings.
Wide windows show a right rail. Narrow windows show a Contents button below the document title.

## Operations

- Open the project map to process new chat messages and approved material excerpts. Each batch commits its graph updates and checkpoint together. Each update checks source versions and material scope before it commits.
- Refresh a card summary, project Notes, or card Notes independently. A failed or canceled publication keeps the previous accessible publication.
- Open a verified source from the map or Notes. The chat route opens the source branch and message. The material reader opens the source page and highlights its verified text range. Browser Back restores the map selection or the Notes reading position.
- Hide a connection from its inspector. The map and the engine omit the connection. The Hidden connections list lets the user restore it. Feedback stays in the project database.
- Set a material page limit and explicitly allow selected text. Reducing the limit withholds affected derived data. Clear the saved selections to revoke all Knowledge access to the material.

The static Learning engine is the default. The desktop and browser use the same project operations. The CLI and headless tests can call Core with the same engine and an injected completion function.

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
| A5 | Learning `headlessUpdate.test.ts`, `generateSummary.test.ts`, and `generateNotes.test.ts` | Scripted responses preserve the correction. Live model behavior is unverified. |
| A6 | Learning `generateNotes.test.ts` | Tests preserve the exact quote, leave the outcome open, and assign one primary section. |
| A7 | Core `knowledgeNotes.test.ts` and browser `projectKnowledge.spec.ts` | Project Notes publish before summaries. Core separately tests card Notes. |
| A8 | Core `knowledgeNotes.test.ts` and `cardSummary.test.ts` | A changed dependency marks the affected publication stale. Refreshes are independent. Retained sections preserve their text. |
| A9 | Browser `projectKnowledge.spec.ts`, `knowledgeMapFixture.spec.ts`, and `knowledgeNotesFixture.spec.ts` | The real project route returns to the selected card. The fixtures also verify viewport and reading-position restoration. |
| A10 | Desktop `knowledgeMapLayout.test.ts` and browser `knowledgeMapFixture.spec.ts` | Adding nodes keeps the saved positions of existing nodes. |
| A11 | Core `materialMap.test.ts`, `materialVisibility.test.ts`, `materialSummary.test.ts`, `materialNotes.test.ts`, `materialChatContext.test.ts`, and `materialReconcile.test.ts` | Tests cover blocked reads, visible outputs, late responses, and loss of access after narrowing or replacing selections. The map withholds derived text even if its citation omits the withdrawn material. |
| A12 | Core `knowledgeNotes.test.ts` and `updateKnowledgeMap.test.ts` | Final-section failure and cancellation keep the previous publication. Retry resumes from a committed checkpoint. |

The headless A-to-C case made two map requests. The engine estimated 1,302 and 1,432 input tokens. It made zero requests on an unchanged reopen. The deterministic provider test checks the expected link, correction, and evidence. Live-provider token counts, false merges, missing links, and unsupported claims need a separate model-quality run. Alternate chat order is deferred.

The browser upgrade tests preserve existing chat data and apply the Knowledge schema. The static build tests check Learning selection, an alternate vertical, and fixture exclusion.
