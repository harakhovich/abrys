import type { KnowledgeNote, KnowledgeSection } from '@abrys/core';
import { fixtureKnowledgeNote, type KnowledgeNotesFixtureScope } from './knowledgeNotesFixture';

const introduction = `A good introduction gives the interviewer a useful map of the conversation. Begin with the kind of engineering work you have led, the people you supported, and the scope of the decisions you owned. Offer one example that illustrates how these pieces fit together. A project name alone rarely gives the listener enough context to choose a follow-up question.

Prepare a short version and a longer version. The short version should identify your current or most recent role, the kinds of teams you have worked with, and the responsibility you want next. In the longer version, add a decision that changed how your team worked. Explain what you personally decided and where a teammate supplied expertise or led the work. This distinction makes the story credible and lets you give appropriate credit.

### A rehearsal checklist

- Name the team’s purpose before listing technologies.
- Give one concrete example of supporting an engineer.
- Say what changed without assuming the interviewer knows your organization.
- End with a sentence that links your experience to this role.

Practice the introduction aloud. If a sentence contains three unrelated examples, keep the strongest and save the others for questions. Stop while the listener still remembers the first example. The goal is to create an opening for discussion, not to answer every possible interview question in advance.`;

const people = `## 2.1 Managing underperformance

### Typical interview question

Tell me about a time you had to manage an underperforming employee.

### Case background

One of the engineers on my team was a junior developer who had been working with us for approximately nine months. We discussed a particular incident involving a missed feature flag and a subsequent handover of release responsibilities to another engineer. [Interview account](#knowledge-source-initial) The original conversation contained a different tenure estimate. The later correction is the estimate to carry into the answer. [Tenure correction](#knowledge-source-correction)

### Management approach

An isolated operational mistake is insufficient to establish a pattern of underperformance. First reconstruct the conditions around the failure. Ask which review steps were explicit, what the engineer could observe, and whether a second person had responsibility for the release. Separate missing information or unclear process from a known expectation that was not met. If earlier examples exist, describe them in concrete terms and record what coaching had already occurred.

The answer should distinguish the immediate action from the longer management response. Transferring release ownership reduced uncertainty during the incident. It does not show that the engineer's performance improved. Explain how you would agree on observable expectations for the next release and schedule a check-in. If the record does not show a subsequent change, say so plainly. [Release handover wording](#knowledge-source-correction)

### Prepared answer

> I had a junior engineer on my team who had been with us for about nine months. During a release we discovered that a feature flag had been missed. I asked a colleague to take over the release so we could stabilize the immediate situation. I treated that operational mistake as a reason to check our expectations and support, rather than as evidence of a broader performance pattern.

This is rehearsal wording. Confirm the actions that happened after the incident before describing them in an interview. The discussion raised the possibility that the manager intervened later than they should have. It did not establish the outcome. [Timing discussion](#knowledge-source-late)

### Open questions

- What measurable improvement was observed?
- Could the intervention have happened earlier?
- What would I do differently today?

## 2.2 Motivation and career development

Start with recent work rather than asking an engineer to name a permanent motivation. Ask about a week that went unusually well and one that was frustrating. Listen for ownership, collaboration, depth, pace, learning opportunities, or the ability to see who benefits from the work. A person can want more independence on one task and more support on another. Treat those answers as signals to test.

Agree on a small opportunity that fits the person and the team. An engineer interested in architecture might co-lead a design review before taking responsibility for a large migration. Someone who enjoys mentoring could onboard a colleague and discuss what they learned afterward. Decide what support you will provide, when you will check progress, and what a useful result would look like. In an interview, describe how you listened and revised the plan when you got new information.

## 2.3 Conflict resolution

Find out whether the disagreement is about facts, priorities, decision rights, or working relationships. Speak with the people involved and ask what a satisfactory decision would preserve for them. If the dispute concerns a design choice, agree on the criteria before comparing solutions. If it concerns behavior, name the specific behavior and its effect without assigning motives.

Close with an owner, a next step, and a time to review the result. If one option is chosen, make sure the people who preferred the other option understand the reason. Respectful disagreement can continue after a decision. A practical follow-up asks whether the team can work together and whether the decision still meets the criteria.`;

const technical = `Technical leadership is easiest to demonstrate through a decision that could have gone another way. Describe the starting condition, the constraints, and the information available at the time. Name who needed to agree and who would have to maintain the result. Explain how you made the decision easier to inspect, for example by asking the team to write down the assumptions that would change the recommendation.

### Trade-offs worth explaining

| Decision factor | Example evidence | Interview follow-up |
| --- | --- | --- |
| Operating cost | Time the team spends responding to incidents | What would make the more expensive design worthwhile? |
| Delivery risk | Changes that require coordinated releases | How could the team test the riskiest assumption first? |
| Reversibility | Work needed to return to the previous design | Who can decide to roll back and what will they monitor? |
| Ownership | Teams responsible for maintenance and on-call | What support will the receiving team need? |

When the risk is difficult to estimate, describe a trial with a clear exit condition. An investigation may reveal that a migration is unnecessary. That can be a sound result if you can explain what was learned and why the team changed direction. Avoid suggesting that every difficult technical decision needs a large process. Identify what made the example worth the coordination it required.

For a smaller case, return to [the release discussion](#section-em-people). Explain how role clarity during a handover relates to technical risk without claiming that the handover resolved the underlying people issue.`;

const behavioral = `Behavioral answers work best when the listener can distinguish your knowledge at the time from what you learned later. Begin at the decision point. Give the relevant constraint and a short description of the situation. Then state the action you took and why it was reasonable with the information available. Finish by explaining which signal now prompts you to act earlier.

### When the result was uncertain

An uncertain result can still be useful. Name the outcome you could observe and the one you could not. If a team adopted a new check-in routine, describe the routine as a process change. Do not frame its adoption as a performance improvement unless the evidence supports that statement. In the release case, rehearse a follow-up that acknowledges the uncertainty in [the prepared answer](#section-em-people).

Ask a rehearsal partner to interrupt with these questions:

- What did the engineer know before the release?
- What did you learn only afterward?
- How did you know the original decision was reversible?
- What would have made you choose a different response?

Write down the places where your answer becomes vague. Those are often the places where you need to check the original conversation before making the story shorter. Leave a blank rather than filling it with a guess.`;

const projects = `Select two project examples that demonstrate different kinds of management work. A project where you clarified ownership can sit beside one where you helped a team make a technical decision or improve its ability to deliver safely. Give each example a short title, the period it covers, and the team’s responsibility. Then identify the part of the work you led directly.

### A project example with a deliberately long heading that tests whether the outline can wrap without narrowing the document column

Start with a short account of the conditions before the work. What was difficult, and for whom? Which parts were visible to the team and which depended on another group? Explain how you narrowed the goal to something that could be completed and assessed. Include a detail about what you chose not to do and how you communicated that boundary.

For results, prefer facts you can verify. If you have a measured reduction in operational interruptions, explain the comparison period and the definition used. If you have qualitative evidence, record who supplied it and what they observed. If a change happened during the same period but you cannot isolate the cause, do not claim attribution. A clear account of the limits of an example is better than a precise number with unclear meaning.

Before using either example, ask a colleague to listen for your contribution, the team’s contribution, and the result. If they cannot separate those parts, revise the order before adding more detail.`;

const interviewer = `Choose questions that help you understand the responsibilities of the role. Ask what the team expects from its manager in the first few months and how that expectation changes once the manager knows the team. Ask who owns technical decisions and how decisions are made when product, engineering, and operations disagree.

### Questions to bring to the interview

- What should this team be able to do better in six months?
- How does the organization decide when to invest in reliability or developer experience?
- What support is available to managers who are coaching an engineer through a difficult period?
- How does the team review a decision that did not have the expected result?

Listen for concrete examples. If the interviewer describes a general principle, ask how it affected a recent decision. Keep a note of anything that changes your understanding of the role. After the interview, compare your observations with your own goals. Distinguish a fact about the team from an impression formed during a short conversation.`;

export type NotesReadingExample = 'interview' | 'technical';

export function notesReadingExample(example: NotesReadingExample, scope: KnowledgeNotesFixtureScope, refreshed: boolean): KnowledgeNote {
  const base = fixtureKnowledgeNote({ kind: 'project' }, refreshed);
  const citations = Object.fromEntries(base.sections.flatMap(({ citations: refs }) => Object.entries(refs)));
  const section = (id: string, title: string, markdown: string, sources: KnowledgeSection['citations'] = {}): KnowledgeSection =>
    ({ id, title, markdown, citations: sources, cards: {}, connections: {} });
  const chapters = example === 'interview' ? [
    section('em-intro', '1. Professional introduction', introduction),
    section('em-people', '2. People management', people, citations),
    section('em-technical', '3. Technical leadership', technical),
    section('em-behavioral', '4. Behavioral interview questions', behavioral),
    section('em-projects', '5. Selected project examples', projects),
    section('em-questions', '6. Questions for the interviewer', interviewer),
  ] : [
    section('kv-budget', 'Memory budget', [
      String.raw`Estimate the cost per token before selecting a context limit. For a cache with \(L\) layers and \(H\) retained key-value heads:`,
      String.raw`\[B = 2L H D T S\]`,
      String.raw`Here \(D\) is the head dimension, \(T\) is the number of tokens, and \(S\) is the number of bytes per value.`,
      '## Worked example',
      '| Parameter | Value |\n| --- | ---: |\n| Layers | 28 |\n| Key-value heads | 8 |\n| Context tokens | 8192 |',
      '### Compute bytes',
      '```ts\nconst estimateKeyValueCacheMemoryBudgetForLongContextInference = (tokens: number) => 2 * 28 * 8 * 128 * tokens * 2;\n```',
      'The output counts cache storage. Model weights and temporary allocations require a separate budget.',
    ].join('\n\n')),
  ];
  return { ...base, scope, sections: scope.kind === 'card' ? chapters.slice(example === 'interview' ? 1 : 0, example === 'interview' ? 2 : 1) : chapters };
}
