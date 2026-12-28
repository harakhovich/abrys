# Abrys Design System: Base Components and Adoption Plan

- **Status:** Proposal for review.
- **Current rules:** Follow [UI contracts](../../DESIGN.md) and [agent instructions](../../AGENTS.md).
- **Scope:** The shared React interface for desktop and the browser demo.
- **Evidence:** Abrys browser captures, first-party reference screenshots, and source review. The proposed design still needs usability and native desktop checks.

## Summary

Define the base components first: **Button**, **IconButton**, **Input**, **Field**, **Switch**, and **Line item**. A field groups an input with its label, help, and error. A line item aligns the name of an item with its optional description, status, and trailing control.

Use Abrys tokens and current screens as the baseline. Use **Models**, **Web search**, and **Appearance** to test the contracts. Keep their current task flows. Record approved components, examples, and regression checks for coding agents.

## Base components

```text
Tokens: color · spacing · typography · size · focus
   │
   ├─ Button / IconButton    → Run an action
   ├─ Input / Switch         → Enter or change a value
   │
   ├─ Field                  → Label + input + help or error
   └─ Line item              → Title + detail or status + trailing control
                                  │
                                  └─ Settings and other screens
```

| Component | Start with | Contract to approve | First examples |
|---|---|---|---|
| **Button** | Existing React `Button`. Models also has legacy `.btn` callers. | Define when to use primary, secondary, ghost, and destructive styles. Show hover, focus, disabled, and pending. The feature supplies the pending label and prevents repeat submission. | **Save** in Add model and Add API key. |
| **IconButton** | Existing React `IconButton` and system icons. | Require an accessible name. Specify the icon size separately from the pointer target. Use a pressed state only when the action changes a toggle state. | Add (**+**) and Settings Back. |
| **Input** | Native text, URL, password, and search controls. | Define one visual treatment for text entry: height, padding, border, focus, invalid, and disabled. Keep each input type’s native behavior. Start with shared styles. Add a React wrapper only if behavior needs it. | Model ID and API key in Models and Web search. |
| **Field** | Label and input markup in the existing forms. | Specify the order: label, input, then help or error. Associate the label and feedback with the input. The caller supplies validation results and error text. | A rejected key in Add model and a key entry in Web search. |
| **Switch** | Native checkbox semantics and the existing platform appearance check. | Use one focus stop. Make the label clickable. Show on, off, focused, and disabled states. Keep the same meaning across platform appearances. | Image support, Local recommendations, and Web search. |
| **Line item** | Existing Model row and Appearance and Web search rows. | Specify alignment, text wrapping, and the space for trailing controls. Support a title with optional detail or status. Let the feature supply the control and its behavior. A passive row does not become a second button. | An Appearance value row and the Web search switch row. Check the Model row before extending the pattern to lists. |

### Decide where behavior belongs

| If the task needs… | Use… |
|---|---|
| An action such as Save or Delete | A Button. Use an IconButton when the icon alone is clear and has an accessible name. |
| One editable value with help or validation | A Field with a native input. |
| An on/off value | A Switch. The feature decides when to apply the value. |
| A title and its current setting or action | A Line item. Use a switch, radio, selector, or button as the trailing control. |
| A panel change or return to a parent view | The existing tab, Back, or Close pattern. Do not put navigation behavior inside a field or line item. |

Approve a small set of reference states before changing callers. Put normal, focused, disabled, and invalid states beside each other where applicable. For line items, show a long title, a wrapped description, and a trailing control. Use the same states in light and dark themes. Preserve the current Add model workflow, including provider detection from the URL.

## Scope and references

- [Abrys UI contracts](../../DESIGN.md) specify the current design boundary.
- [Abrys architecture](../../ARCHITECTURE.md) specifies the separation between the view, platform integration, and application operations.
- [ADR-022](../design/Decisions/ADR-022%20Design%20System%20and%20UI%20Patterns.md) records the initial design direction.
- The [component inventory](../design/UX/Component%20Inventory.md) records the current shared components and styles. It lists Radix and a component catalog as absent.
- The [design tokens](../design/UX/Design%20Tokens.md) and [accessibility](../design/UX/Accessibility.md) notes give the existing visual and interaction requirements.

The pilot must reconcile the older design notes with the current implementation. For example, the accessibility note references a Radix dialog. The current UI contracts specify a native HTML dialog for the shared modal. Resolve differences in the accepted design notes as each relevant change ships.

### Abrys implementation baseline

This baseline uses [Abrys commit `ddf312a`](https://github.com/harakhovich/abrys/tree/ddf312abe7098306d056192fffa0f2ee10a13e04).

- [`tokens.css`](../../apps/desktop/src/styles/tokens.css) already has a system font stack and semantic colors. It has explicit light and dark selections and follows the system when no theme is selected. The documented 12, 14, 16, 20, and 24 pixel font sizes are a useful baseline. Keep reading text separate from control text even when they have the same font size.
- [`ModelActions.tsx`](../../apps/desktop/src/components/settings/ModelActions.tsx) draws an action popup inside the Settings dialog through a React portal. [`ActionMenu.tsx`](../../apps/desktop/src/components/ActionMenu.tsx) uses a Tauri menu on desktop and an HTML select in the browser. The implementation has both conventions today. Use the native convention for the Settings proposal.
- The [model scenarios](../../apps/desktop/e2e/scenarios/models.spec.ts) exercise the current popup, keyboard focus, deletion, default fallback, and preservation of conversation history. Preserve these task outcomes when the menu changes. Update tests that specifically require the old popup. Test native interaction on desktop.
- [`Modal.tsx`](../../apps/desktop/src/components/ui/Modal.tsx) uses an HTML `dialog` and `showModal()`. This is the reference for an app-content modal. System dialogs, such as file pickers, follow the platform contract.
- The [Playwright configuration](../../apps/desktop/playwright.config.ts) uses Chromium and `VITE_MOCK=1`. The current model scenarios save screenshots for review. The pilot must add assertions where a visual baseline provides useful coverage.

### What the current screens show

Four model Settings scenarios passed in Chromium. The desktop captures use a 1280 × 720 viewport. The narrow list capture uses a 375 px viewport. These captures show the browser demo. Local and native menus require a packaged app. To reproduce the captures, run `bun run e2e e2e/scenarios/models.spec.ts` from `apps/desktop`.

| Abrys screen | Observation | Effect to check in the pilot |
|---|---|---|
| Remote, empty | The empty state has a text **Add model** button. The add form opens in the same Settings pane. | Preserve the direct entry and the existing Settings frame. |
| Remote, Add model | The inputs span about 694 px. Labels sit above the controls. A blue outline identifies the focused input. | Use this screen to check that labels, borders, and focus have the same treatment as in Web search. |
| Remote, rejected key | The key stays masked and the draft stays open. A red message appears below the image switch. The button returns to **Save**. | Check if users can find the field to correct and retry without help. |
| Remote, populated | Model names and provider names form two lines. The default radio and menu stay visible in the 375 px capture. The add button uses **+**. | Preserve the information order. Check long IDs and row status beside both actions. |

<details>
<summary>Background research: reference screens</summary>

The images show appearance and visible states. The guides and source describe behavior. The reference apps were not run for this pass.

| Screen | What the image shows | What to carry into Abrys |
|---|---|---|
| Jan, [Add Custom Provider](https://github.com/janhq/jan/blob/49a84bdeaebdfc0f36c00f252eb638f516a48432/docs/src/pages/docs/desktop/_assets/add-provider-dialog.png) | One column: provider name, API format radios, base URL, and API key. The name has visible focus. **Cancel** and **Create** sit below the last input, on the right. The name example is in the placeholder. | Use the visible focus state and the URL example as references. Keep a permanent label above each input. Use a placeholder for an example only. |
| Jan, [custom provider after creation](https://github.com/janhq/jan/blob/49a84bdeaebdfc0f36c00f252eb638f516a48432/docs/src/pages/docs/desktop/_assets/custom-provider-models.png) | Separate areas contain the base URL, masked API key, and model rows. **Advanced** is beside the key. Model actions align on the right. | Distinguish labels, hints, and actions. Keep Abrys’s one-step add flow. The [Jan guide](https://docs.jan.ai/desktop/remote-models/custom-endpoint) describes provider creation, model discovery, and manual entry as separate tasks. |
| LibreChat, [Settings switches](https://github.com/LibreChat-AI/librechat.ai/blob/5bd07db035f5ce4b1a2352054ae0a374d4d5692f/public/images/user_guides/settings/settings-chat-light.webp) and [provider keys](https://github.com/LibreChat-AI/librechat.ai/blob/5bd07db035f5ce4b1a2352054ae0a374d4d5692f/public/images/user_guides/settings/data-provider-keys-light.webp) | Section labels group settings. Switches align at the row edge. Provider rows show the name, a short status below it, and an outlined **Set API Key** or **Update** button. | Put short state text next to the item it describes. Use a quiet row for image support. The [Settings guide](https://www.librechat.ai/docs/user_guides/settings#api-keys) also describes errors below the affected input. |
| LibreChat, [model search](https://github.com/LibreChat-AI/librechat.ai/blob/5bd07db035f5ce4b1a2352054ae0a374d4d5692f/public/images/user_guides/models/picker-search-light.webp) and [Agent Builder](https://github.com/LibreChat-AI/librechat.ai/blob/5bd07db035f5ce4b1a2352054ae0a374d4d5692f/public/images/user_guides/agents/builder-filled-light.webp) | Search sits directly above the results. The selected result has a check. The builder has a separate, narrow form with a disclosure above its bottom action. | Treat search, selection, and form submission as different controls. Keep the selected state visible without relying on color. |
| ChatGPT, [Data controls illustration](https://images.ctfassets.net/j22is2dtoxu1/lbas_img_odVuCsWAHAV59WiVtwxieYFXoqVL6n5VbTxzo__DJnY/3a61005227f7ad66173db5e6420a8998/lbas_img_odVuCsWAHAV59WiVtwxieYFXoqVL6n5VbTxzo__DJnY.png) | A section heading and short introduction lead into rows. Each row puts a label and a muted explanation on the left. A button or switch sits on the right. Thin lines separate the rows. | Use this hierarchy for the image capability and hardware filter. The image is a crop, so it cannot establish the surrounding navigation. |

**Limits.** Jan is a reference for entering a custom API URL. Its provider page has several bordered groups and actions. Do not use that page as the visual baseline. LibreChat’s [custom endpoint guide](https://www.librechat.ai/docs/quick_start/custom_endpoints) describes administrator configuration. ChatGPT’s [GPT configuration guide](https://help.openai.com/en/articles/8554397-creating-a-gpt) describes choosing a recommended model. Neither reviewed flow shows user entry of an arbitrary endpoint and model ID. The images do not show a pending connection check. Use the Abrys feedback rules below.

</details>

## First uses in Settings

The pilot keeps the current screen structure and task order. Add model keeps its existing fields, width, and submit label. The URL continues to determine the provider. The detected provider is information; it is not a picker.

| Area | What Abrys has today | Contract to test |
|---|---|---|
| Fields | Models and [Web search](../../apps/desktop/src/components/settings/WebSearchSettings.tsx) already share `.model-form`, a feature-named CSS class. Each form supplies its own markup and feedback. | Define one layout for a visible label, native input, optional help, and error. Reuse the current 42 px Settings input height as a starting value. Match border, radius, and focus across text, URL, and password fields. Check default, focused, invalid, and disabled states in both themes. |
| Buttons | The shared `Button` and `IconButton` exist. Models still uses legacy button classes. | Use the existing API for primary, secondary, destructive, and icon-only actions. Keep the current labels and action order. Give icon-only actions localized names. During a check, show the operation state and prevent repeated submission. |
| Switches and rows | Image support, Local recommendations, and Web search repeat the switch markup and native appearance check. Models and Web search use different row layouts. | Share the switch behavior where these uses agree. Retain native appearance where available. Use one focusable control with a clickable label. Keep the label and optional explanation together and align the switch to the row edge. Keep radio and action semantics separate. |
| Navigation | Settings has section tabs and Models has its own tab bar. Add model and Add API key both open within the current Settings pane. | Keep the current hierarchy. Use the same heading and Back treatment in both forms. Align tab focus and selected states with their existing roles. Restore focus to the entry control on return. |

### Put feedback where the user can act

| Feedback | Placement | Example |
|---|---|---|
| Field error | Under the affected input. Mark it invalid and associate the message with it. On submit, focus the first invalid input. | A provider identifies a rejected API key. Keep unrelated entries and keep the key masked. |
| Form error | Inside the form, near the submit action. State a recovery action when known. Keep the draft available. | A provider times out or returns an error that does not identify a field. |
| Row status | On the row that started the operation. Keep the message visible while the user can act on it. | A saved model fails a connection check, or a Local download is verifying. |
| Panel error | In place of the unavailable content. Offer retry when the operation supports it. | The Local catalog did not load. |
| Completion | Announce it once. Show durable state where the user returns. Use a transient notice only for supplemental feedback. | The new model appears in the list. |

Use color with text. Announce a new failure or a meaningful status change once. Avoid repeating the same error in the form and a floating notice. Keep provider error mapping, validation, and retry in the feature or application operation. The shared field supplies the accessible connection between the input and its message.

### Make Back, Close, and Escape predictable

1. **Tabs** select a peer panel. Keep the existing keyboard navigation and a visible selected state. Check focus at the narrow width.
2. **Back** returns from the current form to its originating panel. Restore focus to the entry action or its replacement when the list changes.
3. **Escape** dismisses the innermost open menu or confirmation first. In an idle form it acts as Back. At the Settings root it closes Settings.
4. **Close** closes the Settings window and restores focus to the control that opened it. During a blocking operation, keep existing dismissal rules and make the pending state visible.

Keep action menus native on desktop and use the standard HTML fallback in the browser. Review a native menu separately from tab and form navigation.

<details>
<summary>Background research: LibreChat source findings</summary>

This study uses [LibreChat commit `f445c04`](https://github.com/LibreChat-AI/LibreChat/tree/f445c04b73675af84b80c66b4fa9c62a919620a8). The findings describe source behavior. They do not establish visual quality or accessibility conformance on their own.

### Theme and control architecture

LibreChat has three relevant integration points: the application in `client`, the shared React package in `packages/client`, and the chat components in `packages/chat`. The [client package](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/package.json) exports components and a theme stylesheet. The [application stylesheet](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/client/src/style.css) imports the token stylesheet from the shared source.

1. The [default theme stylesheet](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/theme/defaults.css) defines stock light and dark values. It includes color, typography, and control metrics.
2. The [semantic token stylesheet](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/theme/tokens.css) imports the defaults and fonts. Tailwind maps utility names to CSS properties for surfaces, text, borders, controls, and focus.
3. The [theme provider](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/theme/context/ThemeProvider.tsx) and [theme application utility](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/theme/utils/applyTheme.ts) write resolved runtime values to the theme root. Stock styles can render before a runtime theme applies.
4. Components read the roles through their styles. Features supply content and behavior through component props. The runtime theme registry and the CSS defaults have overlapping values. A [parity test](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/theme/defaults.spec.ts) checks that they agree where required.

This lets a theme change the color of a control without a change to its callers. It also introduces a dependency between the CSS properties, the utility names, and the runtime theme rules. For Abrys, document this separation of roles and values in the existing CSS. Introduce new layers only when the current ones cannot serve a demonstrated use.

### Component comparison

| Area | LibreChat approach | Decision for Abrys |
|---|---|---|
| Typography | The [font stylesheet](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/theme/fonts.css) supplies Inter and several other families. Theme defaults assign the UI font. | Keep system UI fonts and the Abrys reading baseline. Adapt named type roles. Evaluate size and line-height pairs with real content. |
| Spacing and control metrics | The default theme defines role-specific heights: 2.25 rem for a standard control and 2.5 rem for a default button or field. | Use roles to align neighboring controls. Check alignment in context before choosing sizes. |
| [Button](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/components/Button.tsx) | A variant recipe and Radix Slot support variant, size, shape, and composition with another element. The default is `type="button"`. | Keep the small native HTML button API. Use a composed component for a row, toolbar, or disclosure. |
| [Icon button](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/components/IconButton.tsx) | A required label gives the button an accessible name. The theme supplies control metrics. | Keep the existing Abrys `IconButton` contract, which already requires a label. Check the glyph and target sizes separately. |
| [Field recipe](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/components/Field.ts) | One recipe aligns input, textarea, and field-style select triggers. An invalid state changes the control border. | Share field styling where the same roles occur. Associate error text with the control. Preserve semantics and the composer’s separate behavior. |
| [Switch](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/components/Switch.tsx) | Radix supplies the switch primitive. The API requires an accessible name. The styles extend the target beyond the track and respect reduced motion. | Adapt the naming and target rules to HTML and system-supported controls. Test the actual pointer target. |
| [Settings row](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/client/src/components/Nav/SettingsTabs/ToggleSwitch.tsx) | A row puts the label, optional details, and trailing control together. State binding stays in the feature wrapper. | Share layout parts where model and appearance settings demonstrate the same needs. Keep radio, switch, and action semantics distinct. |
| [Value selector](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/components/Dropdown.tsx) and [action menu](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/components/DropdownPopup.tsx) | Ariakit provides selection, search, and menu behavior. The menu models items, separators, checked states, and submenus. | Adopt clear item roles and ordering. Keep native desktop menus and standard HTML controls in the browser demo. Leave selection and command actions distinct. |

### Product integrations

- **Settings:** [SpeechToTextSwitch](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/client/src/components/Nav/SettingsTabs/Speech/STT/SpeechToTextSwitch.tsx) calls `ToggleSwitch`. The wrapper binds feature state through Recoil or Jotai and gives the shared switch the label ID. Abrys can use the same separation with its current state and application operations.
- **Chat:** [ChatComposer](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/chat/src/components/composer/ChatComposer.tsx) uses the shared [Composer](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/components/Composer.tsx). The chat layer supplies mention handling and key actions. The shared composer handles text entry and the send or stop control. It accounts for IME edge cases and focus when Stop disappears. Abrys already shares a composer between chat contexts. Test these behaviors before changing its component boundary.
- **Model picker:** [ModelSelector](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/client/src/components/Chat/Menus/Endpoints/ModelSelector.tsx) uses a feature-specific [CustomMenu](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/client/src/components/Chat/Menus/Endpoints/CustomMenu.tsx). It handles search and selection separately from the shared action popup. Abrys can use this as evidence to keep the model picker and row actions semantically distinct.
- **Conversation navigation:** The [chat filter menu](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/client/src/components/Conversations/ChatFilterMenu.tsx) uses Ariakit items for filter state and submenus. The button styles also include row actions revealed on focus or hover, with rules for open states and touch. For Abrys, make important actions discoverable and verify reveal behavior with keyboard and pointer input where used.

### Strengths and weaknesses

**Strengths.** Semantic roles let themes change together. The field recipe helps controls remain aligned as the theme changes. Accessible names are explicit in shared control APIs. Source tests cover interactions that are easy to miss, such as [closing a menu before its host dialog on Escape](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/components/DropdownPopup.dialog.spec.tsx) and [applying theme values to shared controls](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/packages/client/src/components/SharedControlsTheme.spec.tsx).

**Weaknesses and trade-offs.** The large button recipe gives many contexts a name in the basic API. Some names describe layout, such as row, tile, or stack. Compound rules repair conflicts between variant, size, and shape. Each added variant makes the combinations harder to document and review. The shared action menu and specialized application menus create separate surfaces where focus, Escape, and selection can differ. This can be appropriate for different tasks, but it requires separate integration tests. The CSS and TypeScript theme defaults serve distinct entry points and require parity tests. Abrys has no demonstrated need for this duplication.

These are source-based judgments. This study did not render LibreChat or run its tests. It does not claim that a given theme passes contrast requirements or that one layout is easier to use.

The [LibreChat root license](https://github.com/LibreChat-AI/LibreChat/blob/f445c04b73675af84b80c66b4fa9c62a919620a8/LICENSE) is MIT at this commit. This proposal recommends adapting design decisions. If a later change copies code, record the source and version. Verify file and asset licensing, and retain the applicable notices.

</details>

## Target architecture

| Layer | Responsibility | Examples |
|---|---|---|
| Foundations | Define named visual values and their use. | Typography roles, spacing, color, borders, radius, elevation, focus, motion, icon and control sizes. |
| Basic components | Render a single accessible control. | Button, icon button, text input, switch, checkbox, select, badge, and progress indicator. |
| Composed components | Arrange controls with a shared layout and local interaction rules. | Line item, field with a label and error, search field, action trigger, tabs, and dialog footer. |
| Patterns | Specify behavior across controls and screens. | Confirm deletion, recover from errors, show download progress, and restore focus after a dialog. |
| Product features | Own task state, copy, and the actions available to the user. | Models, chat, documents, and onboarding. |

Features use the lower layers. Shared controls must not import feature modules, model providers, SQL, or transport adapters. They receive display data and callbacks. The screen owns the draft and presents loading and error states. The application layer validates the draft, checks the connection, and persists the result. It owns effect ordering, deadlines, and retry rules. Test the operation without React. Keep native menus and credential storage in platform adapters.

### Foundations and themes

Use the existing `styles/tokens.css` as the source of visual values. Define a small scale of raw values. Assign names to their roles, such as reading text, secondary text, focus, control border, or selected surface. Components use the role names. Add a component-specific token when it represents an independent decision that the theme must control.

- **Typography:** Define heading, UI label, body, reading, caption, and code roles. Record the family, size, weight, and line height. Keep the current system fonts and reading metrics as the baseline for comparison.
- **Spacing and size:** Define padding, gaps, and control heights. Specify separate values for the icon glyph and its input target. Use one default control density. Add a compact size only when the measured layout needs it.
- **Colors:** Define foreground and surface pairs for default, subdued, hover, active, selected, and status roles as applicable. Check contrast on the actual surface. Use text or an icon where color alone cannot communicate the state.
- **Shape and layers:** Use a small set of radii and shadows. Record which surfaces use them. Keep overlay order explicit for app-owned content.
- **Motion:** Document which transitions convey a change of state. Honor the system reduced-motion preference. Check that removing motion leaves a clear result.
- **Platform:** Use system symbols and behavior where the current contracts require them. Test the actual system fonts on macOS and Windows.

Use the same role names in light and dark themes. Keep one authoritative value for each role in each theme. The [Design Tokens Community Group format](https://www.designtokens.org/tr/2025.10/format/) defines typed values, aliases, and composite values for exchange between tools. It is a stable Community Group report. CSS variables are sufficient for the pilot. Consider that format when a second tool or renderer needs the same token data.

### Shared component contract

For each shared component, document:

1. Purpose, when to use it, and what to use for similar tasks.
2. Parts, labels, content limits, and screen-reader semantics.
3. Default appearance, supported variants, sizes, and the tokens they use.
4. Applicable states and events. Separate focus, selected, checked, and pressed states.
5. Keyboard, pointer, focus, and dismissal behavior.
6. Behavior at narrow widths, with long text, and with reduced motion.
7. Examples in real screens, owners, tests, and platform differences.

| Component | Initial contract |
|---|---|
| Button and icon button | Keep a small set of emphasis variants. Use the existing size API as the baseline. Require a localized name for icon-only actions. Document disabled and pending actions and prevent repeat activation where needed. |
| Text input, textarea, and field | Use native HTML semantics. A field associates a visible label, help text, and error with the input. Standardize borders, focus, and errors. The composer owns auto-height, send shortcuts, and composition input. |
| Switch, checkbox, and radio | A switch represents an on/off setting. A checkbox represents an independent selection. Radio buttons represent an exclusive choice, such as the default chat model. Keep the visual layout consistent without changing the semantics. |
| Line item | Use a stable order: optional leading icon, title, description or status, and trailing control. Document wrapping and alignment. Give focus to interactive controls only. |
| Action menu and items | The feature supplies localized labels, action order, and availability. The platform displays a native desktop menu. Use a standard HTML control in the browser demo. A command menu and a value selector serve different purposes. |
| Tabs, progress, and dialogs | Use a label and a selected panel for each tab. Give progress feedback a clear label and status. Keep cancellation and confirmation in the feature. Define where focus goes after the action. |

### Architecture references

The [GOV.UK patterns guide](https://design-system.service.gov.uk/patterns/) separates reusable controls from guidance for tasks. Its [contribution criteria](https://design-system.service.gov.uk/community/contribution-criteria/) require evidence of usefulness, consistency, and versatility. Apply these criteria at the scale of Abrys. A control can stay within its feature until a second real use confirms the shared contract.

Use the [WAI-ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/patterns/) for web interaction patterns. Use [WCAG 2.2](https://www.w3.org/TR/WCAG22/) for accessibility criteria. WCAG applies directly to the web interface and is a reference for shared app content. Verify native behavior with the platform's assistive technology.

## Adoption plan

| Stage | Work | Exit criteria |
|---|---|---|
| 1. Review the component states | Inventory the current primitives and duplicate styles. Use real examples from Models, Web search, and Appearance. Compare base components in both themes. | The reviewer approves each component’s purpose, parts, states, and use rules. |
| 2. Pilot the components | Apply the approved contracts to two forms and two settings rows. Reuse existing controls. Share new code when the examples need the same behavior. | Both forms keep their task order. Check component states, field errors, and focus. Keep the meaning of each trailing control. |
| 3. Extend within Settings | Apply the approved rules to Local, Embeddings, and saved models as applicable. Align the action menu with the platform contract. | Long names and progress fit. Default selection, deletion, and install recovery pass. Both desktop and browser behavior have evidence. |
| 4. Check the composer | Evaluate the accepted tokens and button primitives in main and side chats. | Draft entry, IME input, send, stop, multiline growth, and focus work in both containers. Share only the rules that serve both surfaces. |
| 5. Expand where needed | Use the accepted contracts in sidebar, reader, and thread UI as those features change. Record exceptions and retire superseded styles after their last use. | At least two real cases support each shared addition. Document any remaining feature or platform differences. |

Keep each stage reviewable on its own. Separate visual changes from behavior changes where this makes the evidence clearer. Treat a new dependency, standalone package, styling framework change, or additional theme family as a separate decision with a proven need.

## Instructions for coding agents

These are proposed rules. After the pilot, put the approved rules and examples in [`DESIGN.md`](../../DESIGN.md). Add a short instruction in [`AGENTS.md`](../../AGENTS.md) that points to them. Keep the rules in one place.

```text
User task → Existing example → Controls and states → Checks → Review
                  |
                  └─ No matching pattern? Explain the gap before adding one.
```

| Step | Instruction | Evidence in the change |
|---|---|---|
| **Find the example** | Read `DESIGN.md`. Find the closest approved screen and its tests. Identify the user task and the behavior that must stay the same. | Name the example and any difference that the task requires. |
| **Assemble the screen** | Start with the existing layout, tokens, and controls. Use a heading for the task and make the primary action clear. Add a border, icon, card, or badge only when it helps the user identify a group, action, or state. | Show the new screen beside the approved example. Give a reason for any new visual treatment. |
| **Define states and navigation** | Specify the applicable states before implementation. Decide where each status appears and where keyboard focus goes. | Show the initial state and at least one affected state, such as pending, error, or empty. Give the expected result of Back or Escape when applicable. |
| **Check the change** | Exercise one affected user task from entry to result. Check the relevant error or recovery path. Review light and dark themes, keyboard focus, and narrow layout. Check native behavior when the change uses a system control. | Report the checks that ran and any that could not run. For an intentional visual change, show before and after views with the same fixture. |
| **Review shared changes** | Check affected callers before changing a shared component or token. Ask for review if a new pattern changes how users navigate or recover. | Name the affected callers. Include evidence from two real uses before promoting a new pattern to the shared API. |

Use the smallest useful set of examples. Start with an approved field in Models and Web search, a switch row in Web search, and navigation into and out of both forms. For each example, record the source file, applicable states, and one common mistake. Keep the example in the real screen so a reviewer can compare it with a new use.

### Pilot evaluation tasks

Use the same tasks before and after the pilot. Review them using a keyboard and a pointer. Compare where users hesitate, lose focus, or activate the wrong control. Record the task, environment, and result.

1. **Add a remote model.** Give the reviewer a provider URL, key, and model ID on a fixture card. Confirm that they can add the model without instructions about the screen. Repeat with an Azure deployment and a server that does not need a key.
2. **Recover from a failed check.** Use fixtures for a rejected key, a timeout, and a save failure. Confirm that the reviewer can identify the failure and retry without re-entering unrelated data. Verify that two submit actions do not create two rows. Verify that a failed draft does not change the saved default.
3. **Return to the list.** Use Back and Escape with an idle draft. Check the originating tab and focus. Repeat with successful submission when the original empty-state button is gone.
4. **Find and install a local model.** Search by a partial name and change the hardware filter. Confirm that an exact installed match is absent. Start an install, cancel it, and retry. Check the inline state at each step.
5. **Manage a saved model.** Change the chat default, open the native row menu, and cancel deletion. Check that focus returns to the correct row. Confirm deletion and verify default fallback and preserved chats. Verify that adding an embedding model does not change the chat default.
6. **Check narrow layouts.** Use a 375 px browser viewport and the minimum supported desktop width. Include a long model ID, a wrapped helper message, and a long translated action. Check that no action is hidden or requires horizontal scrolling.

Before rollout, fix a task that cannot be completed, a keyboard trap, a missing accessible name, or an unreadable state. Record other issues and assign an owner before the next migration stage.

### Visual review

Use the same fixture content and viewport for the Abrys before and after images. Use the published reference images to compare hierarchy and grouping. Record the OS, zoom, theme, and font settings for the new images. Capture default, focused, and selected states. Include a long label and an error.

1. Measure the text roles, line height, control heights, and gaps. Check where nearby controls align.
2. Compare the order of attention. Check whether the title, current state, primary action, and secondary actions are easy to find.
3. Compare the same input and error states in Models and Web search. Check that progress and retry stay close to the action.
4. Record what to keep, change, or reject. Give each decision a reason tied to a task.

Approve the Settings direction before reviewing the composer. For the composer stage, repeat multiline entry, IME input, send, and stop in both chat containers. Check reading comfort and focus.

## Quality gates

| Check | Required evidence for affected UI |
|---|---|
| Behavior | Use unit or component tests for public behavior. Use Playwright for tasks that cross controls. Examples: confirm or cancel deletion, restore focus, or send and stop a reply. Use offline fixtures. |
| Accessibility | Check accessible names, expected roles and states, keyboard access, visible focus, contrast, and target size. Test screen-reader announcements for errors and important progress. Avoid announcements for every streamed token. |
| Layout | Check light and dark themes, a narrow browser viewport, and the supported desktop window widths. Include long translated text in English, Czech, and Russian. Check that controls remain reachable when text wraps or grows. |
| Native behavior | Test relevant menus and dialogs in a packaged desktop app. Check keyboard access, Escape, action dispatch, and focus. Use VoiceOver on macOS and Narrator or NVDA on Windows for the pilot. Record platforms that were unavailable. |
| Visual regression | Keep a few deterministic reference images for the affected components and screens. Include focus, status, and error examples. Review differences before updating baselines. Use the same browser, fonts, and environment for each baseline. |
| Integration | Run `bun run check` and `bun run e2e` for implementation changes. The current browser demo cannot exercise native menus or load local models. Use appropriate native checks for these cases. |

Apply WCAG 2.2 AA contrast thresholds where applicable: 4.5:1 for normal text, 3:1 for large text, and 3:1 for required non-text indicators against adjacent colors. Use 24 by 24 CSS pixels as the minimum target size for app-drawn controls by default. The [WCAG target criterion](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) gives exceptions. Prefer more room for important actions and on touch inputs.

Automation checks known conditions. Use manual review to check reading order, wording, clarity of state, and the ease of completing the task. Use [Playwright visual comparisons](https://playwright.dev/docs/test-snapshots) for deliberate visual baselines. A screenshot captured as an artifact is available for review but does not assert visual equality.

## Maintenance

- **Ownership:** Name a maintainer for shared UI contracts and a reviewer for each shared change. Feature owners verify their task behavior.
- **Admission:** Require evidence of repeated use, a documented contract, and a check for existing alternatives. Keep a screen-specific variant in that screen until there is a shared need.
- **Changes:** Record why a new role, variant, or state is needed. Update the component documentation and examples with the change.
- **Deprecation:** Name the replacement and identify affected callers. Migrate one feature at a time. Remove the old API and styles after the last caller moves.
- **Exceptions:** Document the platform, reason, and test. Review the exception when the feature next changes.
- **Review:** After the pilot, compare the count of duplicate variants, unresolved exceptions, and accessibility regressions with the baseline. Also compare the user tasks. A smaller API does not justify worse usability.

Keep examples close to the code that implements them. Start with real screens and test fixtures. Consider a separate component catalog if example discovery or isolated testing becomes difficult. Keep proposals in the roadmap. Move accepted rules into the existing UI contracts and design notes.

## Decisions for the visual review

- Review the shared field states with a long URL and a translated error at the minimum desktop width.
- Check that Back, Escape, and Close restore focus to the expected control in Models and Web search.
- Name one reviewer for the Settings pilot and one maintainer for the shared contracts. Record which packaged desktop platforms they can verify.
