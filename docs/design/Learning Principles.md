---
title: "Learning Principles"
tags: [abrys, learning, research, architecture]
status: accepted
related: ["[[Mission and Principles]]", "[[Tutor System Prompt]]", "[[Context Manager]]", "[[Project Memory]]"]
updated: 2026-12-24
---
# Learning Principles

“I can follow the proof until the author divides by x. Why is that allowed?”

The answer depends on a condition: `x ≠ 0`. If the passage establishes that condition, point to the line. If it does not, explain why the proof needs a separate case for zero.

The learner can question one step, inspect the evidence, and return to the argument.

## When to change the explanation

- **The learner asks about one step.** Start there. For an unfamiliar procedure, work through a short example. Keep the passage visible. See [cognitive load](https://doi.org/10.1007/s10648-019-09465-5) and [worked examples](https://doi.org/10.1111/cogs.12086).
- **The learner knows the procedure.** Skip familiar steps. A researcher can know calculus and still need help with one symbol. [The value of detailed guidance depends on prior knowledge](https://doi.org/10.1207/S15326985EP3801_4).
- **The learner asks why.** Show the link between the assumption and the result. To isolate a condition, change it and compare the cases. See [elaborative interrogation](https://doi.org/10.1177/1529100612453266) and [case comparison](https://doi.org/10.3389/feduc.2022.979430).
- **The learner offers an explanation.** Identify the first unsupported step. Show how to check it. [Feedback is more useful when it explains the error](https://doi.org/10.3389/fpsyg.2019.03087).

For example, a learner says, “I divided both sides by x, so the only solution to x² = x is 1.”
The division is valid for nonzero x. Substituting zero into the original equation reveals the lost solution.

The learner can try to explain a step in their own words. That effort can [reveal gaps](https://pmc.ncbi.nlm.nih.gov/articles/PMC3062901/) and [support learning](https://doi.org/10.1007/s10648-018-9434-x).
Give a direct solution when asked. Keep practice optional.

To check [transfer](https://doi.org/10.3389/feduc.2022.979430), change the problem. Ask when canceling `x − 2` from both sides of an equation can lose a solution.
Listen for the condition `x ≠ 2` and a check of the original equation at `x = 2`.

## What the application can infer

A question identifies what the learner wants to discuss. It cannot establish proficiency. A request for a diagram applies to this answer unless the learner says otherwise.
Avoid assigning a [fixed learning style](https://doi.org/10.1111/j.1539-6053.2009.01038.x).

The Learning vertical supplies the [tutor prompt](../../verticals/learning/prompts/chatSystemPrompt.ts) through `CoreCtx.chatSystemPrompt`.
Core still supplies [thread tasks and one-turn style instructions](../../packages/core/src/prompts/turn.ts).
The [[Context Manager]] selects history, memory, and evidence. The reader keeps a discussion beside its source.
[Project memory](Projects/Project%20Memory.md) describes what the application can reuse across conversations.

## Evidence and evaluation

The [research catalog](../research/learning-science-sources.md) guides design. Exclude tier C from supporting evidence.
Request tests can verify which passage reaches the model. Reviewers can check whether the answer identifies the missing condition.
To measure learning, compare groups with equal time, material, and model access. Later, ask each learner to solve a new case without help.
We have no controlled estimate of the effect of Abrys on learning.
