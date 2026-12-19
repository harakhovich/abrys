---
title: "Two-stage conversation documents"
tags: [abrys, materials, knowledge-notes, evals]
status: accepted
related: ["[[Knowledge Notes]]", "[[Main Chat]]", "[[Materials — Import and Indexing]]"]
updated: 2026-11-26
---
# Two-stage conversation documents

A conversation document turns a chat into a short book. It gives the reader a clear account of the subject, the important steps, and the results. A long chat can produce several parts. After more discussion, the next request adds a continuation to the same document.

Use two stages. The planner reads the main chat and its side chats. It selects the important points and puts them in reading order. The writer makes each part from the plan and the original evidence.

## Current behavior

| Area | Current implementation | Decision |
| --- | --- | --- |
| Source scope | The form asks the user to select side chats. | Include the main chat and all its side chats by default. |
| Long sources | One rolling summary is the input for the next group of messages. | Split the source into balanced batches with overlap. Pass a short summary between batches. Keep the evidence for the outline. |
| Output | The chat opens a single Markdown note above the composer. | Open Markdown and PDF artifacts from the chat header in a separate window. |
| Next request | Each request creates an independent note. | Continue the existing document from its last saved source position. |

See [chat note generation](../../../packages/core/src/materials/chatStudyNote.ts), [the note prompt](../../../packages/core/src/compaction/rolling.ts), and [the chat header](../../../apps/desktop/src/components/ChatPage.tsx).

## Application flow

```mermaid
flowchart TD
    A[Main chat and side chats] --> C[Source snapshot]
    C --> D[Stage 1. Read overlapping batches in order]
    S[Short chapter summary] --> D
    F --> S
    D --> E[Update the chapter plan]
    P[Saved document summary and source position] --> C
    P --> E
    E --> F[Stage 2. Update the chapter draft]
    C --> F
    F --> G[After the last batch, save parts and source positions]
    G --> H[Chat header artifacts]
    H --> I[Separate Markdown or PDF window]
    G --> P
```

After each batch, the writer updates the chapter draft. Its short summary supplies the context for the next batch. The saved document summary supplies the context for the next part.

| Component | Responsibility |
| --- | --- |
| Chat UI | Start or continue a document from the chat header. Show progress and list saved artifacts. |
| Core | Read the sources. Apply the model limits. Call both stages through `LLMProvider`. Check the results and save them. |
| Planner | Select evidence for the purpose. Make an outline and set the part boundaries. |
| Writer | Write short chapters in reading order. Use the original evidence for statements, quotes, and attribution. |
| Local storage | Store the completed parts, source references, and the position for the next part. |

## Source snapshot

| Source | What Core reads | Reference |
| --- | --- | --- |
| Main chat | Active messages in conversation order. Include complete messages and saved text from stopped replies. | Chat ID, thread ID, and message version. |
| Side chats | Active messages in all side chats of the same chat. Keep the link to each parent message. An absent or empty side chat list is valid. | Thread ID and message version. |

Keep room in the source contract for a later option to omit side chats. The first UI uses all available side chats by default. A chat with no side chats can still produce a document. Both model stages use chat messages as evidence. Additional source materials belong to a later release.

Omit deleted or excluded messages, drafts, and technical compaction records. Use Merge entries as links to side chat evidence. Count the original text once. Include the linked evidence only if its side chat and messages are in scope.

Give each source a stable key and a revision. Use short reference IDs in model requests. Map these IDs back to the original sources. End the read transaction before the first model call. Both stages use this snapshot.

## Long sources and model limits

Set a source budget for each model call. Reserve space for the instructions, the plan, the short summary, and the output. Keep the whole chat in the source set. Read the batches in order.

$$
B_{\mathrm{source}}=W_{\mathrm{context}}-T_{\mathrm{instructions}}-T_{\mathrm{plan}}-T_{\mathrm{summary}}-T_{\mathrm{output}}-T_{\mathrm{margin}}
$$

Count the tokens in all input fields. Set the output reserve at or below the model's output limit. Include the overlap in the source budget.

Use \(T\) for the number of source tokens, \(B\) for the source budget, and \(O\) for the target overlap. For \(0 \le O < B\), use this estimate for the batch count and length.

$$
N=\max\left(1,\left\lceil\frac{T-O}{B-O}\right\rceil\right),
\qquad
L=\left\lceil\frac{T+(N-1)O}{N}\right\rceil
$$

For example, 10,000 source tokens, a budget of 4,000, and an overlap of 400 give three batches of 3,600 tokens. Adjust the boundaries to keep complete turns or blocks where possible. Count the tokens again after each adjustment. The final request must fit in the model window.

| Step | Method |
| --- | --- |
| Divide the source | Make batches of similar size in tokens. Repeat the end of one batch at the start of the next. Keep the same source IDs and ranges in the overlap. Divide a large turn at text block boundaries. |
| Read the first batch | Select key points with message references. Use the last saved chapter summary for a continuation. Start with empty fields for the first part. |
| Read a later batch | Pass the short chapter summary from the previous batch. Use it to connect the next discussion to the current chapter. |
| Keep the evidence | Keep extracted points from each batch with their source references. Count a point from the overlap once in the outline. Keep this evidence separate from the short chapter summary. |
| Update the outline | Extend the outline after each batch. Combine repeated points. Keep differences in meaning, conclusions, and attribution. If needed, combine groups of batch results in more than one pass. Keep the source IDs at each pass. |
| Update the chapter draft | Write from the current plan and its source messages. Update the two summary fields after the text exists. After the last batch, assemble the chapters in reading order. |
| Divide the output | Use chapter boundaries to make parts. If a chapter exceeds the writer limit, divide it at a section boundary before the request. Keep the order from the outline. |

Use complete model responses at every step. If a necessary source or section still exceeds a model limit, show the location and report the error. Keep all saved parts available.

The handoff has two short fields within one fixed token budget.

| Field | Meaning |
| --- | --- |
| `discussed` | What the conversation covered in this chapter so far. |
| `recorded` | What the chapter text already says. Use the actual draft or saved text for this field. |

Replace the handoff after each batch. Each field can be empty. Keep exact message references with the evidence.

## Stage 1. Make the plan

Use the purpose from the user when it is available. Otherwise, infer the purpose from the chat and mark it as inferred. If the evidence is weak, make a general record of the discussion.

The planner returns JSON. Core validates the plan before it starts the writer.

| Plan field | Content and validation |
| --- | --- |
| `purpose` | A short description of the result that is useful to the reader. |
| `purposeOrigin` | `user` or `inferred`. Keep an explicit user purpose as the authority for the plan. |
| `parts[].startsNewPart` | Start a new published part at this chapter boundary. A new source batch can continue the current part. |
| `parts[].chapters[]` | Chapters in reading order. Each chapter has a heading and a purpose. Reuse a heading when its subject continues. |
| `chapters[].points[]` | One item for each distinct point. Each item has text, source IDs, and attribution. |
| `sourceIds[]` | One or more reference IDs for the point. Each ID must exist in the snapshot. |
| `attribution.kind` | Use `direct`, `reported`, or `inference`. For `direct`, use the speaker in the source. For `inference`, label the point as an inference. |
| `attribution.reportedSpeaker` | For `reported`, name the person only if the source identifies that person. Keep the report linked to the actual speaker in the chat. |

For an interview review, the plan can include key questions, corrections, and work to do. If the user reports an interviewer's comment, keep that attribution. Quote a person only when the source gives the exact words.

## Stage 2. Write the document

Use the plan as the part of the prompt that changes for each request. Keep fixed rules for style, sources, quotes, and attribution. Pass the plan and the original evidence as data in separate fields. Use the requested language or the language of the chat.

Write connected prose in short chapters. Give the reader the necessary background before each conclusion. Use the same terms in later chapters. Keep examples and comments that explain a change in understanding. Remove repeated explanations and small turns of dialogue. Use lists for steps or comparisons when they help the reader.

Write Markdown as the primary text for each part. Return the Markdown and the two short summary fields in one JSON response. Put source markers such as `[ref:M12]` next to the related text. Core resolves each marker against the snapshot. It makes links to the cited chat messages. It rejects unknown IDs. A valid ID alone does not prove that the source supports a statement.

## Continuation and storage

Keep a document state record in SQLite for each chat. Link the batch records and document parts to this record. Store the source ranges and the summary for each batch. Store the recorded results with the Markdown that the writer used for its summary. Load the two fields together for the next batch or part.

| Record | Fields that the next request needs |
| --- | --- |
| Chat document state | Chat ID, document ID, title, the last valid part, and the current source and document summary references. |
| Source batch | Source range and revisions, overlap, position in processing order, short source summary, and points with source references. Store the splitter, tokenizer, model, and prompt versions. |
| Part | Document ID, part number, previous part ID, material ID, and status. Keep the recorded points with source references and the document summary through this part. |
| Source position | Last examined source position for each thread, with the source revisions. |
| Artifact | Generated part ID, format, and local storage reference. |

1. On the first request, read all sources in scope and write Part 1 or a sequence of parts.
2. On a Continue request, compare eligible chat messages with the per-thread positions saved at publication. A new eligible message in any included thread enables the next part. Load both summary fields from SQLite. Include a new side chat even when it branches from an old message.
3. Process the new messages with the preceding chapter summary and a short overlap of the original text. Include earlier messages that the new text links to or quotes. Keep earlier batch boundaries for sources with the same revisions.
4. Give the planner and writer the saved summary and the necessary original chat evidence. Keep the established terms and continue the narrative. Use the original messages for exact quotations.
5. Keep the earlier parts available. If old evidence changes, show the correction in the next part when it is relevant. Use the current evidence for that correction.
6. If there are no new eligible messages, return the current part before any model call. Otherwise, generate the continuation on request. Rebuild after deletion is a separate action.

The source position includes material that the planner examined and omitted. This prevents the next request from treating old background as new content. The continuation can use earlier evidence to explain a new point. A previous part can give reading context, but citations go to the current original sources.

For example, Part 1 explains the first interview exercise. The user then discusses a timeout in a side chat. Part 2 explains that exchange and cites its messages. It can refer to Part 1 for the initial approach.

Save the new parts and both summary references in the same transaction. Advance the source position in that transaction. Compare the source revisions, the chat's project, and the last valid part with the request. Messages added after the snapshot belong to the next request. A change to evidence in the snapshot stops the save.

Use `knowledge_note` for the Markdown material. Store the relation between its parts and source positions as local metadata. Use the file store for the PDF bytes. Make PDF from the saved Markdown without a second writing request. If PDF export fails, keep the Markdown and allow an export retry. Keep earlier notes available as standalone artifacts.

## Proposed policy for deletion and rebuild

Use one ordered series of active parts. Each part stores the ID of the previous part. If the user deletes one part, restore the document summary from the last valid part before it. Use that summary for the next request.

```mermaid
flowchart LR
    A[Part 1 valid] --> B[Part 2 valid]
    B --> C[Part 3 deleted]
    C --> D[Part 4 out of date]
    D --> E[Part 5 out of date]
    B --> F[Rebuild from Part 2]
```

| Change | Result |
| --- | --- |
| Delete the last part | Delete its Markdown, PDF, and document summary. Use the preceding part as the last valid part. Keep the saved source batches. |
| Delete Part 3 of 5 | Delete Part 3 and its document summary. Keep Parts 1 and 2 active. Mark Parts 4 and 5 as out of date. Keep them available for reading. |
| Rebuild after the deletion | Use only valid parts as document context. Read relevant source ranges again from the saved batches. Add current source changes. Skip the points covered by the valid parts. |
| Change or remove source text | Invalidate the first batch that contains that text, including its overlap. Rebuild the source summaries from that batch forward. |

After a deletion, reuse batch boundaries for matching source revisions. Reuse model output only when the source and both input summary fields match. Start the rebuild on user request. Use facts from the current chat. Load only active parts as document context.

Use the recorded points and their source references to find uncovered evidence after a deletion. A request can write several parts from one snapshot. The last examined source position applies to source analysis. The recorded points show what the active parts cover. Restore the recorded field from the last valid part before any rebuild.

## Chat header and artifact window

| Item | Behavior |
| --- | --- |
| Create document | Put the action in the main chat header. Use it to create the first part. After a part exists, show the action as Continue document. Show generation status near the action. |
| Artifacts | Put the artifact list in the header. List generated parts. Keep each part's Markdown and PDF together. Use a system menu on desktop when the list is a menu. |
| Document window | Open Markdown and PDF from the list in a separate desktop window. Use the same artifact ID for open, reload, and deep links. Keep the chat available in its own window. |
| Browser demo | Open an artifact in a separate browser tab or window. Use standard HTML controls for the artifact list. |

Show the part title and number in the viewer. Let the reader move between parts. Open a source link at its original message if it is available. Show when a source is no longer available. Use the existing Markdown renderer for Markdown text.

## Errors

| Condition | Result |
| --- | --- |
| No usable source | Show an error before the first model call. |
| Invalid plan JSON or unknown source ID | End the request and show a plan error. |
| Provider error, incomplete response, or unknown source marker | Show the cause and the stage. Keep the saved parts and their source position. |
| Snapshot evidence, project, or last saved part changes | End the save transaction. Ask the user to start a new request. |
| PDF export fails | Show a format error for the artifact. Allow a retry from the saved Markdown. |

## Planner evaluation

```mermaid
flowchart LR
    A[Fixed transcript and purpose] --> B[Planner runs]
    A --> C[Human annotation]
    B --> D[Score each plan]
    C --> D
    D --> E[Precision and required recall]
    D --> F[Critical error rate]
```

For each case, a human records the purpose, the required points, and the source messages that support each point. The annotation records the necessary attribution. It also gives criteria for useful optional points. An alternative wording or heading can get the same score.

Core checks the plan format and the source IDs. A human or a calibrated model judge checks the meaning, evidence, attribution, and usefulness. Give credit once for each distinct point. Count a repeated point as `FP` after the first match. Count a wrong statement as `FP`. If that statement leaves a required point uncovered, count that point as `FN_req`.

| Count | Definition |
| --- | --- |
| `TP_req` | Required points that the plan covers correctly. |
| `TP_opt` | Correct optional points that help the reader achieve the purpose. |
| `FP` | Plan points that are irrelevant, unsupported, incorrect, or duplicates. |
| `FN_req` | Required points that the plan omits or does not cover correctly. |

$$
\mathrm{Precision}=\frac{TP_{\mathrm{req}}+TP_{\mathrm{opt}}}{TP_{\mathrm{req}}+TP_{\mathrm{opt}}+FP}
\qquad
\mathrm{Recall}_{\mathrm{req}}=\frac{TP_{\mathrm{req}}}{TP_{\mathrm{req}}+FN_{\mathrm{req}}}
$$

| Example | `TP_req` | `TP_opt` | `FP` | `FN_req` | Precision | Required recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| The plan has two required points, one useful optional point, and two unsupported points. The case has three required points. | 2 | 1 | 2 | 1 | 3/5 = 60% | 2/3 ≈ 66.7% |

Start with five runs per case on the same configuration. Record the source set, planner, prompt version, and judge. Report the mean and the lowest score for each case. Give cases equal weight in the overall mean. Report invalid or empty plans as failures. Report a ratio as unavailable when its denominator is zero. Keep the number of unavailable scores with the mean.

$$
\mathrm{Critical\ error\ rate}=\frac{\text{runs with at least one critical error}}{\text{all runs}}
$$

Mark critical errors in the annotation. A false attribution of human feedback is one example. Report critical errors separately from the mean scores.

Run the offline scorer with `bun packages/core/test/evals/scoreDocumentPlans.ts judgments.json`. Give each matched point its annotation ID. Use the same ID for duplicates. See the [worked scoring example](../../../packages/core/test/evals/scoreDocumentPlans.test.ts) for the input fields and expected scores.

## Verification

| Check | Evidence |
| --- | --- |
| Chat source scope | Use a main chat with two side chats, then a main chat with no side chat data. Check that the default includes all available branches. |
| Long chat | Use a chat that exceeds the model window. Put required evidence in the first batch, the last batch, and a side chat. Score the plan and check the output citations. |
| Document continuation | Save a first part. Add messages and a new side chat at an old anchor. Check that the new part covers the new evidence and keeps the earlier part available. |
| Batch size and overlap | Use a chat that spans three batches. Check the source budget and the overlap. Verify both summary fields against the discussion and the actual chapter draft in the second and third requests. Check the token limit. Count each overlapping point once. |
| Cost of the short summary | Record the input tokens and total time for long cases. Compare required recall with and without the short summary on the same batches. |
| Delete a middle part | Delete Part 3 of five. Keep Parts 1 and 2 active and mark Parts 4 and 5 as out of date. Rebuild from Part 2. Verify reuse of batch boundaries and rejection of cached results that depend on the deleted part. |
| Continuation trigger | With the same messages, Continue makes zero model calls. Add one eligible side chat message and request the next part. Verify that generation starts even if the message repeats an earlier point. |
| Concurrent changes | Add a message after the snapshot. Check that the message is available for the next request. Change a source in the snapshot and check that the save stops. |
| Artifacts | Open Markdown and PDF from the header after a reload. Check that the same part opens in a separate window. Check a link to a source message. |
| Short, connected text | Review the document in chapter order. Check that each chapter has a clear subject, key points appear once, and the next part follows from the earlier text. |
| Effects of the plan | Compare one-stage output, two-stage output, and the same writer with a human plan. Use the same sources and purpose. Score evidence, attribution, and reading order. Hide the method labels from the reviewer. |

First verify the source batches and the outline on long chats. Then verify continuation and saving. Connect the header and the separate viewer to saved artifacts. Measure the first quality baseline before selecting release thresholds.

See [ASD-STE100, Issue 9](https://www.asd-ste100.org/assets/files/ASD-STE100_ISSUE9.pdf) for the writing rules used in this specification.
