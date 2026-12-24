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

- `ui/Button`: native button, default type `button`; variants default/secondary/danger/ghost, sizes default/icon/action/composer. Use for text actions. Source: `apps/desktop/src/components/ui/button.tsx`.
- `ui/IconButton`: Button + AppIcon, required localized `label`, automatic aria-label/title. Supports ref, disabled, aria-pressed, and standard events; does not add a DOM wrapper. Source: `apps/desktop/src/components/ui/IconButton.tsx`.
- `ui/Field`: groups one native control with a visible label above it and help or an error below it. It supplies a control ID if needed and links the label and feedback to the control. It marks the control invalid when an error is present. The caller supplies the control, the help text, and the validation result. Source: `apps/desktop/src/components/ui/Field.tsx`.
- `ui/Switch`: an on/off switch on a native checkbox. WebKit draws the platform switch when it exposes the `switch` property; the component records this in `data-native-switch`. Other engines keep the styled checkbox fallback with switch semantics and keyboard behavior. The caller supplies the clickable label. Source: `apps/desktop/src/components/ui/Switch.tsx`.
- `ui/Modal`: native dialog.
- Input and Line item: shared CSS in `styles/ui.css`, not wrapper components. `.ui-input` styles a single-line native input; `.ui-line` is a row with a wrapping text area and a fixed trailing control. A passive line is not a focus stop.
- States: shared focus-visible via focus-ring, native disabled, hover, and aria-pressed. Do not lose the accessible name when replacing text with an icon.

Do not introduce a wrapper for a single use. Add a new primitive when shared behavior across multiple real components exists.

Example, a field with help and an error:

```tsx
<Field label={t('settings.endpoint')} help={hint} error={error}>
  <input className="ui-input" value={endpoint} onChange={onChange} />
</Field>
```

## Component Pyramid

The UI has three levels. Higher levels compose lower levels. Lower levels never import higher levels.

```
Feature components      ChatConversation · ChatComposer · ModelPicker
Reusable compositions   IconButton · Field · Line item · Modal
Elementary pieces       tokens · native controls · shared styles · Button · Switch
```

| Level | Piece | Source | Role |
| --- | --- | --- | --- |
| Elementary | Tokens | [tokens.css](apps/desktop/src/styles/tokens.css) | Colors, fonts, spacing, radius, sizes. |
| Elementary | Native controls | Platform | `button`, `input`, `select`, `textarea`, `dialog`. |
| Elementary | Shared styles | [ui.css](apps/desktop/src/styles/ui.css) | `.ui-input` and the button states. |
| Elementary | Button | [button.tsx](apps/desktop/src/components/ui/button.tsx) | A named text action. |
| Elementary | Switch | [Switch.tsx](apps/desktop/src/components/ui/Switch.tsx) | An on/off switch on a native checkbox. |
| Reusable | IconButton | [IconButton.tsx](apps/desktop/src/components/ui/IconButton.tsx) | Button and icon with an accessible name. |
| Reusable | Field | [Field.tsx](apps/desktop/src/components/ui/Field.tsx) | A native control with a label and feedback. |
| Reusable | Line item | [ui.css](apps/desktop/src/styles/ui.css) | A row with wrapping text and one trailing control. |
| Reusable | Modal | [Modal.tsx](apps/desktop/src/components/ui/Modal.tsx) | A native dialog. |
| Feature | ChatComposer | [ChatComposer.tsx](apps/desktop/src/components/chat/ChatComposer.tsx) | Text area, model picker, and send/stop. |
| Feature | ChatConversation | [ChatConversation.tsx](apps/desktop/src/components/chat/ChatConversation.tsx) | The shared feed and composer. The main and side containers use it. |
| Feature | ModelPicker | [ModelPicker.tsx](apps/desktop/src/components/chat/ModelPicker.tsx) | The native model select that ChatComposer uses. |

The pyramid is a documentation contract. Use an existing component first. Extract shared behavior only when real callers need it. Do not create directory layers or wrapper abstractions for it.

[chat.css](apps/desktop/src/styles/chat.css) styles the chat text area and the model picker. It reads the tokens. The shared [ui.css](apps/desktop/src/styles/ui.css) does not style them. It styles buttons, inputs, fields, and line items.

### Build-Up Example: ChatComposer

`ChatComposer` composes existing pieces. It adds no new primitive.

1. A native `textarea` receives the text. chat.css styles it. The elementary level supplies the element and the tokens.
2. `ChatComposer` always renders the `ModelPicker` child component using the required `model` prop. `ModelPicker` reuses the existing native select.
3. `IconButton` supplies the send and stop actions with accessible names.
4. `ChatComposer` combines these pieces and owns the keyboard behavior: Enter sends, Shift+Enter inserts a newline, IME composition is safe, and the text area resizes. Its `children` and `error` props are optional slots.

Dependency direction:

- A feature component may compose another feature component. ChatExperience and ThreadFrame both use ChatConversation. ProjectPage uses ChatComposer directly.
- A lower level never imports a higher level. Feature components import elementary and reusable pieces. Shared UI never imports feature code. A primitive does not know about chat, projects, or settings.
- `ChatComposer` owns input and keyboard behavior and the send/stop toggle. It does not own sending, session state, or navigation. The caller passes `text`, `onTextChange`, `onSubmit`, `onStop`, and `sending` as props. The caller owns sending, session state, and navigation.

## Base Component Selection

Use the current Abrys tokens in both themes. Keep the task order and navigation of the screen. The [Component Pyramid](#component-pyramid) shows how these pieces compose. The [Settings Visual Reference](docs/design/UX/Settings%20Visual%20Reference.md) records the Settings hierarchy, row spacing, and grouping rules.

| Component | Use and appearance |
| --- | --- |
| **Button** | Use for a named action. Use one primary button per action group. Use secondary for an alternative, ghost for a low-emphasis action, and danger for the final destructive confirmation. Keep the shared radius and standard 8 px vertical and 14 px horizontal padding. Let longer labels fit. |
| **IconButton** | Use when the icon and its location identify the action. Give it a localized accessible name and tooltip. Use the standard 32 px icon button target unless an existing contract specifies a different size. Use `+` beside a named, populated list. Use a labeled action such as **Add model** in an empty list or when `+` is ambiguous. |
| **Input** | Use a native input for a single-line value. Use text, URL, password, or search according to the value. Share styles first. Use 42 px height, 14 px text, and the medium radius in Settings. Let the form set the width. Use read-only when the user still needs to copy a value. |
| **Field** | Group one control with a visible label above it and help or an error below it. Start with 8 px from label to control and 4 px from control to feedback. Link the label and feedback to the control. Use placeholders for examples only. The caller supplies the validation result and message. |
| **Switch** | Use for an on/off setting. Keep the same label in both states. Put the label and optional explanation at the start of the row. Put the switch at the end. Make the label clickable. Give the switch one keyboard focus stop. Space changes its state. |
| **Line item** | Use a title, optional detail or status, and one trailing control or action group. Let text wrap. Keep trailing controls visible at narrow widths. Give focus to the controls only. Do not box a standalone row. Use a subtle divider between rows if needed. Put an outline around the group if the group needs a boundary. |

### Switch Appearance and Behavior

- In the macOS desktop app, use the native WebKit switch appearance. Let the system draw its track and thumb.
- In the browser, show a switch. If native appearance is unavailable, style a native checkbox as a switch and keep its switch semantics and keyboard behavior.
- Show on and off with the thumb position as well as color. Keep a visible keyboard focus outline.
- Keep **Use in answers** and **Accepts images** as switches. Web search saves immediately. Accepts images changes the Add model draft until **Save**.
- If an immediate save fails, restore the last saved value and show the error on the affected row.

### Feedback and Navigation

| Situation | Rule |
| --- | --- |
| Button hover or focus | Keep the size and label position. Show the shared 2 px keyboard focus outline without clipping it. |
| Pending action | Keep the action in place. Show a short status when necessary. Prevent repeat submission. |
| Field error | Keep the entered value. Mark the input invalid and associate the message with it. On submit, focus the first invalid input. Keep essential help available. |
| Form error | Put it near the submit action. Use this placement when the error does not identify a field. |
| Row or panel error | Put it on the affected row or where the unavailable content would appear. Announce new failures once. |
| Back or Escape | Return from an idle form to its originating panel. Restore focus to its entry action or the replacement action. Escape dismisses an open menu or confirmation first. At the Settings root, Close or Escape returns focus to the Settings opener. |

Add model stays URL-first. The detected provider is information. Keep the fields, their order, and **Save**. Keep action menus native on desktop and use the standard HTML fallback in the browser.

Use the shared `ChatComposer` for chat. It combines a native text area, a model selector, and a Send or Stop icon button. Use the composer dimensions below. Keep keyboard focus distinguishable on each control. Keep send errors below the composer.

### Review a Component Change

1. Use the closest existing example. Use the Settings pilot for fields, switches, rows, and Back.
2. Specify the affected states and focus behavior before implementation.
3. Check the normal state and the relevant pending, error, disabled, or empty state.
4. Check keyboard use, light and dark themes, and narrow widths. Verify native controls in the desktop app.
5. For a visual change, compare before and after views with the same content. Report any check that could not run.
6. Check the [Component Pyramid](#component-pyramid). Reuse the closest existing level. Feature code imports shared UI. Shared UI never imports feature code.

## Tokens and CSS

- `styles/tokens.css`: colors for both themes, system fonts, spacing/radius, sizes. Use semantic variables instead of repeated values.
- `styles/globals.css`: base rules, shell, and remaining existing screens.
- `styles/ui.css`: shared buttons and their states, plus the shared Field, single-line Input, and Line item styles.
- `styles/chat.css`: sole styles for messages, renderer, input, and side-chat frame, including responsiveness.
- Load order: globals → ui → chat. Global rules must not override narrower component states and media rules.

Current values: reading 16/26, user 16/24; action 28px, icon 32px, send 36px. Composer minimum 52px, textarea 36–180px; composer radius 28px, user bubble 22px. Colors — existing semantic tokens plus `--btn-bg`, the primary button background that keeps its label at 4.5:1 contrast in both themes; light and dark themes are required.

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
