# How chat applications write and retrieve memory

For Abrys, separate three decisions. Does the statement apply beyond this turn? Does it change an existing entry? Does the next question need it?
The [implementation plan](../roadmap/Shared%20Context%20and%20Memory.md) gives test cases for each decision.

## Can the chat model request a write while it answers?

Yes. All three implementations below expose a tool to the chat model. None of the reviewed paths requires a memory field in every answer.

| Application | During a turn | Separate review |
|---|---|---|
| Hermes Agent | The model requests an addition, edit, or removal. | An optional [background task](https://github.com/NousResearch/hermes-agent/blob/393773ea0e62ad029b56b7346e20848124806782/run_agent.py#L800-L840) can review a copy of the conversation. |
| LibreChat | The application can [register `set_memory` and `delete_memory`](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/api/src/agents/memory.ts#L646-L682) for the chat model. | A separate model call can review recent messages after a turn. |
| Letta V1 | The model can [insert or search archived passages](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/services/tool_executor/core_tool_executor.py#L39-L55). | We did not assess background processing in Letta. |

A turn starts with a user message and ends with the answer. A turn can require several calls to the model provider.

## Hermes Agent: what deserves space in every session?

“Use metric units throughout my work.” The model can save this preference in `USER.md`.
[The prompt](https://github.com/NousResearch/hermes-agent/blob/393773ea0e62ad029b56b7346e20848124806782/agent/prompt_builder.py#L220-L253) reserves built-in memory for facts that apply across sessions.
It directs task-specific procedures to skills.

[`_memory_tool`](https://github.com/NousResearch/hermes-agent/blob/393773ea0e62ad029b56b7346e20848124806782/tools/memory_tool.py#L251-L301) checks the target and write policy.
[`MemoryStore.add`](https://github.com/NousResearch/hermes-agent/blob/393773ea0e62ad029b56b7346e20848124806782/tools/memory_tool_store.py#L509-L539) skips exact duplicates and rejects additions over the limit.
The [profile defaults](https://github.com/NousResearch/hermes-agent/blob/393773ea0e62ad029b56b7346e20848124806782/tools/memory_tool.py#L38-L61) allow 1,375 characters for the user and 2,200 for notes.
An [unattended review](https://github.com/NousResearch/hermes-agent/blob/393773ea0e62ad029b56b7346e20848124806782/tools/memory_tool.py#L180-L220) must stage edits and removals for approval.
[`_patch_entry`](https://github.com/NousResearch/hermes-agent/blob/393773ea0e62ad029b56b7346e20848124806782/tools/memory_tool_store.py#L232-L250) refuses an edit if the selected text occurs twice in the entry.

[`load_from_disk`](https://github.com/NousResearch/hermes-agent/blob/393773ea0e62ad029b56b7346e20848124806782/tools/memory_tool_store.py#L315-L352) takes a snapshot of `USER.md` and `MEMORY.md`.
[`_memory_parts`](https://github.com/NousResearch/hermes-agent/blob/393773ea0e62ad029b56b7346e20848124806782/agent/system_prompt.py#L624-L634) includes each enabled, nonempty [snapshot](https://github.com/NousResearch/hermes-agent/blob/393773ea0e62ad029b56b7346e20848124806782/tools/memory_tool_store.py#L813-L816) in the system prompt.
An edit leaves that snapshot unchanged until reload. This path has no query ranking. A project decision stored here would also reach unrelated sessions.

## LibreChat: how does a correction find the old value?

“Remember that our minimum follow-up is six months.” The chat model can call `set_memory` after [permission checks](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/api/src/agents/memory.ts#L868-L905).
An optional second model can also review [recent dialogue](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/api/src/agents/memory.ts#L190-L228) beside [existing keys and values](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/api/src/agents/memory.ts#L1470-L1510).
The transcript excludes tool calls and results. The [default instructions](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/api/src/agents/memory.ts#L253-L276) require an explicit request.
[`processMemory` skips tools that require approval](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/api/src/agents/memory.ts#L1133-L1159) during unattended review.

After [token checks](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/api/src/agents/memory.ts#L397-L462), [`setMemory`](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/data-schemas/src/methods/memory.ts#L88-L138) inserts or updates by user, [shared or agent scope](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/api/src/agents/memory.ts#L701-L714), and key.
Changing `minimum_follow_up` to twelve months replaces six. Choosing a different key can leave both values in storage.

For a new chat, [`createMemoryReader`](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/api/src/agents/chat/memories.ts#L76-L102) includes keys only for agents with edit access.
[`getFormattedMemories`](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/data-schemas/src/methods/memory.ts#L279-L335) lists the whole permitted set, oldest update first. The question does not affect selection.
An [empty set](https://github.com/danny-avila/LibreChat/blob/f88d25989de7a797064aee37bad04adb6c8a5319/packages/api/src/agents/memory.ts#L163-L175) yields an availability notice or no text.

## Letta V1: when does the model ask for a saved passage?

This example covers the [retired server](https://github.com/letta-ai/letta/blob/8816d3a8516893bfdc0fa14bfb1235226012e295/README.md#L36-L38).

“Save the follow-up rule for the review.” The model supplies text and optional tags to [`archival_memory_insert`](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/services/tool_executor/core_tool_executor.py#L307-L317).
[`insert_passage`](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/services/passage_manager.py#L563-L605) creates one SQL record in the agent's default archive. It requests an embedding if configured.
Another insert adds a passage. [An update](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/services/passage_manager.py#L652-L670) requires a passage ID.

“What follow-up did we require?” The model can call [`archival_memory_search`](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/services/tool_executor/core_tool_executor.py#L278-L302) with `query="follow-up"`. The executor supplies the agent ID.
The [SQL query](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/services/helpers/agent_manager_helper.py#L1214-L1259) restricts access by organization and linked archive. It ranks vectors by cosine distance or matches a text substring.
The [default limit is five](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/constants.py#L458). SQL applies the [limit before the tag filter](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/services/agent_manager.py#L2494-L2527), so a matching sixth record can disappear.

[`search_agent_archival_memory_async`](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/services/agent_manager.py#L2615-L2670) returns IDs, timestamps, text, and tags, or an empty list.
The [agent loop](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/agents/letta_agent_v2.py#L1184-L1228) turns the result into a tool message.

## Review method

Trace a user statement to storage and a later question to the model. Check scope, corrections, limits, and empty results.
Read one implementation revision per repository. Each link fixes the revision and lines. The examples illustrate the code paths. We did not run these applications.
