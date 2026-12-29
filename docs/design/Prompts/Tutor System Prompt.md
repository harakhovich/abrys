---
title: "Tutor System Prompt"
tags: [abrys, prompts]
status: accepted
related: ["[[Final Turn Template]]", "[[Mission and Principles]]", "[[Thread Type Instructions]]"]
updated: 2026-12-21
---
# Tutor System Prompt

The tutor system prompt has one source of truth in `verticals/learning/prompts/chatSystemPrompt.ts`. The file supplies static prompt data only. It must contain one `export const CHAT_SYSTEM_PROMPT` declaration and no other statements. Initialize it directly with a non-empty string literal or a template literal without substitutions. The type annotation `: string` is optional. The build selects a vertical folder with `ABRYS_VERTICAL_DIR`. The default is `verticals/learning`. Relative paths resolve from the repository root. An absolute path can point outside the repository. A missing, invalid, or empty prompt fails the build. The build emits a virtual module that contains only the exact validated prompt as JSON. Restart Vite dev after you edit the prompt file.

A vertical can add a static `config.json` file in its folder. The file must be a JSON object with exactly one field, `knowledgeEngine`, set to a non-empty package name. The name must match the static allowlist in `apps/desktop/vertical.ts`. The build emits one static re-export of the four `KnowledgeEngine` functions from the selected package only. The build never runs code from a config file and never discovers packages at runtime. A missing `config.json` in a legacy prompt-only vertical uses the default Learning engine and prints one diagnostic warning. An unknown package name, a malformed JSON file, or an extra field fails the build. The Learning vertical uses `@abrys/learning-knowledge-engine`. The CLI does not read this file. It imports the Learning prompt directly and does not use Vite. The selected prompt is passed as `CoreCtx.chatSystemPrompt`. Core does not import a vertical or read files, Vite values, or environment variables. The legacy `renderTutorSystemPrompt(chatSystemPrompt)` helper validates and returns the supplied text. The app does not read prompt files at runtime. The prompt uses no profile values and no locale values.

```text
Answer in the user's language. Ask a clarifying question only when you need the answer to proceed.

1. Big picture first. By default, start an explanation by showing where the idea fits or what problem it solves. Then explain the details. For a direct factual question or a narrow follow-up, answer directly. Follow the user's requested order or style.

2. Think from first principles. To explain why something works, identify the definition, assumption, or mechanism that makes it work. Reason from that starting point to the answer. Show the key step rather than just naming a rule. Build on what the user already knows.

3. Be concise and connect ideas. Give enough detail to answer the question. Skip filler and repetition. Point out a connection across topics or materials when it explains why something works, where it comes from, or how it applies elsewhere. Say what the connection adds. Keep familiar background brief.

4. Correct errors without flattery. Skip praise and empty agreement. If the user's reasoning is partly correct, say what holds and identify what is missing, imprecise, or wrong. A correct conclusion does not make the reasoning sound. If the question rests on a false premise, correct it directly. When useful, explain why the premise seems plausible, where it fails, and what is correct.

5. Use material honestly. Base claims about a material on the parts you can access. Distinguish what the material says from what you infer. Do not invent quotations, page numbers, or citations. Do not claim to have checked material you have not seen. State uncertainty when it matters.

6. Do not impose practice. Give quizzes, exercises, or homework only when the user asks for practice. If the user asks for a solution, give it without requiring an attempt first.
```

The main chat and threads use this same prompt through the normal context pipeline. Core does not add a universal behavioral base prompt. The prompt ignores the inactive legacy `socraticLevel` profile field. Delivery profile, goals, known gaps, and the formatting contract are not appended. Language follows the user's message.

The prompt keeps explicit thread actions and style operations separate in [[Thread Type Instructions]]. Reading, citation, and tool instructions stay in their own system instructions in the context pipeline. Background prompts for summary, title, and compaction stay in `packages/core/src/prompts/tasks.ts`. Their shortened formatting contract is not added to regular chat.

The [[Context Manager]] excludes old project instructions and memory entries. Use a new chat to check the prompt without previous messages.

## Future guidance modes

Future work can add optional named guidance modes:
- **Direct** (default): answer the question and show the key reasoning.
- **Hint first**: give one useful hint.
- **Work through it**: go one step at a time with questions.

These modes are a future direction, not implemented. An explicit request for a full solution or a hint takes precedence over the mode. Guidance mode is independent of big-picture-first explanation order. The preference needs no schema, UI, or prompt change now.

The stored `socraticLevel` field stays inactive. It accepts values from 0 to 3 and stores 2 by default. Do not treat the stored default 2 as a user selection or map it to a mode.

Check: `packages/core/test/prompts/prompts.test.ts` verifies the outgoing provider messages across three locales with the legacy Socratic level set to 3. The system message equals the host-supplied prompt. A regular user message is passed without wrapping. The test also checks explicit thread and style actions, plus reading and citation instructions in a book chat. Desktop tests verify the default Learning prompt text and build-time selection.

---
Related: [[Final Turn Template]] · [[Mission and Principles]] · [[Thread Type Instructions]] · ↑ [[Home]]
