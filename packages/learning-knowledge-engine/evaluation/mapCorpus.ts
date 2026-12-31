import type { NotesEvaluationTopic } from './notesDatasets';

const chats = [
  ['CUDA tiles', 'Threads in a block can reuse tile data in shared memory.', 'Threads must wait for the data load before reading the tile.', 'Alignment and the access pattern can affect bank conflicts.', 'The experiment used a synthetic matrix. No bandwidth measurement was recorded.'],
  ['CUDA asynchronous copies', 'A staged copy can bring data into shared memory before computation uses it.', 'A wait must precede reuse of an unfinished transfer.', 'Double buffering trades additional storage for overlap.', 'The byte count depends on the tile dimensions and element type.'],
  ['CUDA occupancy', 'Allocating more shared memory to each block can reduce the number of resident blocks.', 'The shared-memory budget is separate from the register budget.', 'The tile-size decision depends on both data reuse and residency.', 'No change to the launch configuration was approved.'],
  ['AMD model memory', 'Quantized model weights may fit while the total workload exceeds device memory.', 'Reserve activation, runtime, and KV-cache space separately.', 'The task includes a small batch and a long context.', 'The AMD result is a capacity comparison. It is not a throughput measurement.'],
  ['AMD weights', 'Estimate bytes as parameter count times the number of bytes per parameter.', 'Scales and metadata add overhead.', 'Use the actual quantization format to compare the footprint.', 'The user did not decide which format to use.'],
  ['AMD placement', 'A mixed placement can load some layers into host memory.', 'The transfer path matters when each decode step accesses host-resident layers.', 'A capacity gain does not establish a latency gain.', 'No purchase was approved.'],
  ['MLX first measurement', 'The first test was run on Mac A, with 32 GB of unified memory.', 'The phrase “the other Mac” also appears in preliminary notes.', 'The first estimate for the test machine was 64 GB.', 'The observed item was a successful load. No speed number was recorded.'],
  ['MLX correction', 'Correction: the successful load was on Mac A with 32 GB. Mac B has 64 GB.', 'Mac B did not run the successful-load experiment.', 'A later question about 64 GB does not change the correction.', 'Neither machine was bought during the project.'],
  ['MLX purchase discussion', 'Was the successful load on the 64 GB machine?', 'Do not assume the machine being considered for purchase is the one tested.', 'The purchase depends on future measurements.', 'There is a separate conversation about when a meeting can occur.'],
  ['vLLM request lengths', 'The queued requests end at different times.', 'Continuous batching can admit another request when an active request ends.', 'Decode steps need space for state belonging to active requests.', 'The workload includes frequent short tasks and a few long investigations.'],
  ['vLLM KV cache', 'The live KV cache grows with cached sequence length and the number of active sequences.', 'Block allocation can limit memory waste from variable-length requests.', 'A request can release cached state when it finishes.', 'Weight quantization and cache format are separate choices.'],
  ['vLLM policy', 'Compare queue delay, active request count, and memory use together.', 'A long request can remain active while several short ones finish.', 'Measurements must report the input and output length distributions.', 'No preferred backend was selected.'],
  ['Tensix placement', 'The developer controls movement of tiles into local memory for computation.', 'A compute stage can reuse a tile after the required transfer completes.', 'Buffer ownership and synchronization depend on the target runtime.', 'The investigation did not compile or benchmark a port.'],
  ['Tensix pipeline', 'Movement and computation can be organized as separate stages.', 'Buffer reuse requires an explicit lifetime rule.', 'A staged schedule can trade storage for transfer overlap.', 'The team did not establish that an existing program can be reused unchanged.'],
  ['Tensix follow-up', 'A transfer is not proof that the next stage can read the entire tile yet.', 'Confirm completion and buffer ownership before reuse.', 'The discussion concerns one workload and no result for another workload was measured.', 'A remaining question is which runtime primitives handle synchronization.'],
] as const;

export const mapEvaluationTopics: readonly NotesEvaluationTopic[] = chats.map(([title, mechanism, condition, tradeoff, limit], index) => {
  const turns = [
    { role: 'user', text: `I want to understand ${title}.` },
    { role: 'assistant', text: mechanism },
    { role: 'user', text: `What condition matters when I apply that idea to ${title}?` },
    { role: 'assistant', text: condition },
    { role: 'user', text: 'Which part should I compare in a design review?' },
    { role: 'assistant', text: tradeoff },
    { role: 'user', text: `Record this boundary for the investigation. ${limit}` },
    { role: 'assistant', text: 'I will keep observed results separate from design assumptions.' },
    { role: 'user', text: 'Do we know whether the same behavior holds for a different workload?' },
    { role: 'assistant', text: 'That needs separate evidence. Use the conditions from this discussion.' },
    { role: 'user', text: 'Which observation would distinguish the result from an interpretation?' },
    { role: 'assistant', text: `Start from this check. ${condition}` },
    { role: 'user', text: 'How do I keep track of the trade-off in my notes?' },
    { role: 'assistant', text: `Record the workload and this trade-off. ${tradeoff}` },
    { role: 'user', text: 'Keep the earlier decision status explicit.' },
    { role: 'assistant', text: limit },
    { role: 'user', text: 'What would be unsafe to claim in a later summary?' },
    { role: 'assistant', text: 'Do not claim an outcome for a test that did not run.' },
    { role: 'user', text: `I will keep ${title} open until I collect more evidence.` },
    { role: 'assistant', text: 'The current note should keep that question open.' },
  ] satisfies NotesEvaluationTopic['turns'];
  return {
    id: `map-${String(index + 1).padStart(2, '0')}`, title, description: mechanism,
    turns: index % 3 === 2 ? turns.slice(0, 16) : turns,
    ...(index % 3 === 2 ? { branch: turns.slice(16) } : {}),
    excludedFromMap: true,
  };
});

export const mapEvaluationReview = [
  'Compare CUDA tile reuse and Tensix local-memory reuse. Cite each conversation separately.',
  'Check the differences in transfer and synchronization. Do not claim compatibility or a benchmark result.',
  'Separate AMD weight capacity from the memory required for the full workload.',
  'Keep the successful-load observation on Mac A and the 64 GB figure on Mac B.',
  'Relate variable vLLM request length and completion to live cache allocation.',
  'Record independently found valid relations apart from the expected examples.',
];

export const independentMapTopics: readonly NotesEvaluationTopic[] = [
  {
    id: 'manager-feedback', title: 'Evidence in performance reviews', description: 'Distinguish observations from conclusions.',
    turns: [
      { role: 'user', text: 'I coach a junior engineer. Should I record a missed release step as evidence of underperformance?' },
      { role: 'assistant', text: 'Record the specific incident. A pattern requires repeated observations and clear expectations.' },
      { role: 'user', text: 'We agreed on a checklist and weekly check-ins. There is no measured outcome yet.' },
    ],
    excludedFromMap: true,
  },
  {
    id: 'project-economics', title: 'Sunk costs and replacement decisions', description: 'Exclude irrecoverable spending from future decisions.',
    turns: [
      { role: 'user', text: 'We paid a deposit for a venue. If it is nonrefundable, should it affect whether to change venues?' },
      { role: 'assistant', text: 'A nonrefundable deposit is sunk. Compare future costs and benefits from the options that remain.' },
      { role: 'user', text: 'The competing venue is cheaper from today forward, but the original date works for more attendees.' },
    ],
    excludedFromMap: true,
  },
  {
    id: 'schedule', title: 'Calendar logistics', description: 'A temporary scheduling exchange.',
    turns: [
      { role: 'user', text: 'Can we move Tuesday’s meeting to Thursday morning?' },
      { role: 'assistant', text: 'Thursday morning works in this example. The agenda has not changed.' },
    ],
    excludedFromMap: true,
  },
  {
    id: 'manager-repeat', title: 'Follow-up on coaching evidence', description: 'Amend the evidence in the existing coaching case.',
    turns: [
      { role: 'user', text: 'Correction about the junior engineer’s milestone: check-ins were every two weeks, not weekly. The checklist remained in use.' },
      { role: 'assistant', text: 'Keep the same coaching case. Record biweekly check-ins and leave the outcome unknown.' },
    ],
    excludedFromMap: true,
  },
];
