# Abrys — UI Contracts

Adopted 2026-11-09. This describes the current foundation and evolution rules, without a redesign. The product specification lives in `docs/design/`.

## Primary Rule

**Follow OS native components and standards.** Message menus are native Tauri Menus; select/textarea are platform-standard elements. Icons: SF Symbols from AppKit on macOS, Segoe Fluent/MDL2 on Windows, vector fallback when unavailable. Do not replace native menus with HTML imitations.

The "⋯" menu for chats in the sidebar and inside a project also opens a native Tauri Menu: rename, move, and delete with a system separator before delete. Sizes, colors, spacing, navigation, and popup dismissal belong to the OS, without an HTML portal. The browser demo uses a standard `select`; a desktop API failure does not replace the native menu with a custom popup.

The "⋯" menu in the project header uses the same native components and opens a rename dialog or delete confirmation.

## One Chat — Different Containers

Main and side chats must reuse components from `apps/desktop/src/components/chat/`:

| Component | Responsibility |
| --- | --- |
| `ChatConversation` | Feed, reading/scrolling, waiting, own-message counter, shared composer |
| `ChatMessage` | User/AI, bubble, actions, versions, editing, streaming, stopped/error |
| `ChatComposer` | Shared textarea, Enter/Shift+Enter/IME, auto-height, send/stop |
| `ModelPicker` | Native select and display of existing core roles/overrides |
| `MarkdownRenderer` | Single place for Markdown, KaTeX, tables, code, and diagram rendering |

Branch creation is available only from the main chat. In the side chat, `ChatMessage` receives `allowBranching=false`: no branch-creation item, branching gestures, or nested-branch counter. The "⋯" menu is available in both chats for deleting a message. Message component and styles remain shared.

The message toolbar provides editing own text, copy, regenerate response, and "⋯". There are no pin, exclude-from-context, or separate trash buttons. Delete lives in the "⋯" native menu and is unavailable during generation; the browser demo uses a standard select.

ThreadFrame owns the shared side-panel layout, including header, Back, Close, actions, source preview, and conversation. Message and book-discussion containers provide breadcrumbs, data, and available callbacks. ThreadList uses the same frame and row actions. ThreadActionsMenu provides the native menu, browser fallback, and delete confirmation. `ThreadFrame` sets the thread scope when it renders the conversation. Source containers coordinate creation and sending.

## Primitives

- `ui/Button`: native button, default type `button`; variants default/secondary/danger/ghost, sizes default/icon/action/composer. Use for text actions.
- `ui/IconButton`: Button + AppIcon, required localized `label`, automatic aria-label/title. Supports ref, disabled, aria-pressed, and standard events; does not add a DOM wrapper.
- `ui/Modal`: native dialog. Unchanged in this iteration.
- States: shared focus-visible via focus-ring, native disabled, hover, and aria-pressed. Do not lose the accessible name when replacing text with an icon.

Do not introduce a wrapper for a single use. Add a new primitive when shared behavior across multiple real components exists.

## Tokens and CSS

- `styles/tokens.css`: colors for both themes, system fonts, spacing/radius, sizes. Use semantic variables instead of repeated values.
- `styles/globals.css`: base rules, shell, and remaining existing screens.
- `styles/ui.css`: shared buttons and their states.
- `styles/chat.css`: sole styles for messages, renderer, input, and side-chat frame, including responsiveness.
- Load order: globals → ui → chat. Global rules must not override narrower component states and media rules.

Current values: reading 16/26, user 16/24; action 28px, icon 32px, send 36px. Composer minimum 52px, textarea 36–180px; composer radius 28px, user bubble 22px. Colors — only existing semantic tokens; light and dark themes are required.

## Content and Responsiveness

- In a regular chat header, the title opens a native menu with rename. Delete is not yet available. The browser demo uses a native select.

- Empty textarea is single-line; placeholder is ellipsized, not scrollable. Typed text wraps and grows in height up to the limit.
- Reader tools: search is a magnifying-glass action that expands to a focused search field and collapses when the empty field loses focus or after Clear. Secondary actions such as Select area live in the view actions `⋯` menu; page, zoom, and rotate stay visible. A selected passage exposes a compact thread icon, and Cmd/Ctrl-click on the selection opens the same discussion.
- Assistant replies show one collapsed Sources disclosure with the total count. Expanding it groups Web and Documents; each row carries a search or file icon. Web rows show title, hostname and a two-line snippet, document rows keep citation links, and long lists scroll inside the panel.
- Regular anchor is a short preview. Formulas get natural height and vertical margins, without line-clamp; very tall content is capped at 30vh/240px with accessible vertical scrolling. Wide formulas scroll inside their own math block.
- Panel is 420px; at window widths up to 1100px it overlays the main chat. Below 800px the sidebar becomes an overlay and shared paddings for both conversations shrink.
- Collapse button is on the right in the header of the open navigation. In collapsed state the open button stays at the top left. Navigation is also toggled by Cmd/Ctrl+Backslash. In a wide window the panel smoothly collapses to a strip with new chat and search. State is remembered. Below 800px the panel slides over content and closes on Escape or click outside. With system reduced-motion enabled, transitions are instant.
- New chat styles and UI states are added to the shared component, then work in both containers. Differences are allowed for frame/navigation, not for messages or input.

## Iteration Boundary

Other screens may still contain legacy HTML/CSS. Mass migration of settings/sidebar, new palette, new libraries, and changes to model/context logic are out of scope for this refactor. Evening check: both chats, narrow window, formulas with fractions/limits, empty placeholder, focus/disabled, menus, and both themes.

## Tabs Experiment: "Document" and "Chat"

The project page has tabs "Chats", "Materials", and "Memory". Documents are shown under "Materials". In the left menu, a project has a single list with regular chats and books that have a conversation. The first submitted question adds one book row to the list. It opens the "Chat" tab for that book and shows unread replies.

A document row has a single header with file name, tabs "Document" and "Chat", and an actions menu. "Document" hosts the existing reader with its tools. "Chat" hosts the main chat sourced from this row. A regular chat opens directly into the conversation, without a tab bar. The tab bar sits immediately above the workspace and uses existing tokens and focus states in both themes. Arrows, Home, and End work as in current project tabs. On narrow windows the workspace is fully given to the selected tab, while the sidebar opens on top. The Chat tab uses the shared chat experience with its own compact toolbar and does not repeat the standalone chat header or the document-creation action.

### Scenarios

- "New chat" leads to a regular conversation. In the project "Materials" tab, the upload area opens a native file picker and accepts drag-and-drop. After import the list stays open. Rows show indexing status. A material opens by name. For images, the saved original is available under the "Document" tab.
- First entry into a row opens "Document". Subsequent entries restore the last tab for that material. Switching preserves position, zoom, and the document discussion panel, while the conversation preserves scroll, draft, and ongoing generation. Replies received while reading are visible via the counter on the "Chat" tab.
- Chat for a new material shows an empty conversation with an input. The first submitted question creates a bound chat. Older bound conversations are accessible via the conversation switcher inside the "Chat" tab. By default the last used conversation opens; on first entry with multiple conversations the one with the most recent activity opens. A link to a specific chat opens exactly that chat.
- A citation from chat opens "Document" at the specified page or selection. Going back restores the place in chat. The "Ask about selection" action still opens a local discussion in the reader. The "Chat" tab is for questions about the document as a whole.
- The native menu for a document row contains "Rename document", "Reindex", and "Delete document…". Deleting a conversation keeps the document in the list. Deleting a document keeps conversations, moves them to regular list rows, and shows "Source unavailable". Saved citations open a snapshot of the source where available. In the browser demo, actions use standard HTML controls. The Chat tab does not show a separate conversation actions menu; multiple conversations use a selector.

### Experiment Boundary

A material row uses the existing chat-to-source link within the project. Previous routes open the desired tab and specific conversation or anchor. The UI reuses the reader, main chat, and application operations. Merging conversations and schema migration are not required for the experiment.

To verify, walk through four scenarios in both themes and in a narrow window. Open a material without a conversation and return to the same page after the first question. Switch tabs during a response and check draft and generation. Open a citation and return to the message. Find two old conversations for one document from a single project row.
