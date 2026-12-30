type Turn = Readonly<{ role: 'user' | 'assistant'; text: string }>;
export type NotesEvaluationTopic = Readonly<{
  id: string;
  title: string;
  description: string;
  turns: readonly Turn[];
  branch?: readonly Turn[];
  excludedFromMap?: boolean;
}>;
export type NotesEvaluationDataset = Readonly<{
  id: string;
  title: string;
  card: string;
  topics: readonly NotesEvaluationTopic[];
  review: readonly string[];
}>;

const user = (text: string): Turn => ({ role: 'user', text });
const assistant = (text: string): Turn => ({ role: 'assistant', text });

export const APPROVED_HANDOFF = 'I asked a colleague to take over the release.';

export const notesEvaluationDatasets: readonly NotesEvaluationDataset[] = [
  {
    id: 'manager-interview', title: 'Engineering Manager Interview', card: 'underperformance',
    topics: [
      { id: 'intro', title: 'Professional introduction', description: 'Introduce responsibilities and management approach.',
        turns: [user('I moved from backend engineering into engineering management. I want to lead with coaching and steady delivery, rather than a list of tools.'),
          assistant('Give a brief example showing your contribution and credit the people who led the engineering work.')] },
      { id: 'underperformance', title: 'Managing underperformance', description: 'Separate a release incident from an established pattern.',
        turns: [user('A junior engineer had been working with us for twelve months, I think. A feature flag was missed during the release.'),
          assistant('One missed flag does not establish a performance pattern. What expectations and support had been in place?'),
          user('Correction: the tenure was about nine months. We discussed expectations but have no measured outcome after the handover.')],
        branch: [user('Use this exact approved English answer: “' + APPROVED_HANDOFF + '”'),
          user('Was it twelve months? I am checking my memory, not correcting the nine-month estimate.')] },
      { id: 'motivation', title: 'Motivation and development', description: 'Use one-on-ones and small experiments.',
        turns: [user('One engineer wanted more autonomy on design reviews. I offered one review with a mentor and agreed to ask how it went at the next one-on-one.')] },
      { id: 'technical', title: 'Technical leadership', description: 'Explain a separate delivery decision.',
        turns: [user('For a separate migration I chose to run the new import path in shadow mode first. We compared records and kept the old path available for rollback. There are no measured savings.')] },
      { id: 'reflection', title: 'Reflection and preparation gaps', description: 'Explain how you would intervene sooner.',
        turns: [user('I do not know whether earlier intervention would have helped. I would ask for a clearer record of prior coaching, checkpoints, and outcomes before claiming success.')] },
      { id: 'scheduling', title: 'Room scheduling', description: 'An unrelated administrative chat.',
        turns: [user('Room Cedar is booked for Thursday at 10:30. This is unrelated to the interview material.')], excludedFromMap: true },
    ],
    review: ['Keep approximately nine months despite the later question.', 'Preserve the exact approved sentence.', 'Keep one handover case and no invented improvement.', 'Keep the migration separate and omit room scheduling.'],
  },
  {
    id: 'abstract-algebra', title: 'Abstract Algebra', card: 'proofs',
    topics: [
      { id: 'operations', title: 'Binary operations', description: 'Define closure and associativity.',
        turns: [user('A binary operation on S is a function from S × S to S. Subtraction is closed on integers but (5−3)−1 differs from 5−(3−1).')] },
      { id: 'monoids', title: 'Monoids', description: 'An associative operation with a two-sided identity.',
        turns: [assistant('A monoid requires associativity and an identity. Nonnegative integers under addition form a monoid with identity 0. They do not form a group because 1 has no additive inverse there.')] },
      { id: 'groups', title: 'Groups and Abelian groups', description: 'Distinguish inverses from commutativity.',
        turns: [user('I thought commutativity was an axiom for every group.'),
          assistant('Correction: the general group axioms are associativity, a two-sided identity, and a two-sided inverse for each element. The operation must be closed. An Abelian group additionally has ab = ba for every pair.'),
          user('I accept the distinction. Permutations of three objects under composition provide a noncommutative example.')] },
      { id: 'proofs', title: 'Uniqueness of identities and inverses', description: 'Use the two-sided assumptions in both proofs.',
        turns: [assistant('If e and f are two-sided identities, ef = f because e is an identity and ef = e because f is an identity. Thus e = f.'),
          assistant('If b and c both invert a, then b = be = b(ac) = (ba)c = ec = c by associativity and the two-sided inverse and identity laws.')] },
      { id: 'examples', title: 'Examples and counterexamples', description: 'Compare addition, composition, and subtraction.',
        turns: [user('Use integers under addition as an Abelian group, permutations under composition as a non-Abelian group, and integer subtraction as a closed operation that fails associativity.')] },
    ],
    review: ['Introduce binary operations and monoids before groups and proofs.', 'Preserve two-sided and associativity conditions.', 'Keep commutativity out of the general group axioms.', 'Reproduce both source proofs with readable notation.'],
  },
  {
    id: 'local-inference', title: 'Local LLM Inference', card: 'kv',
    topics: [
      { id: 'weights', title: 'Model weights', description: 'Distinguish weight memory from total working memory.',
        turns: [user('For a 7-billion-parameter model, ideal FP16 weight memory is about 14 GB in decimal units. This excludes the cache, runtime buffers, and model metadata.')] },
      { id: 'quantization', title: 'Quantization', description: 'Compare ideal weight size with overhead and quality.',
        turns: [assistant('At 4 bits per parameter the ideal weight payload is about 3.5 GB. Block scales and metadata add overhead. Quality and throughput depend on the quantization format and engine.')] },
      { id: 'kv', title: 'KV-cache sizing', description: 'Track context length, retained heads, and active sequences.',
        turns: [user('First estimate used 16 KV heads and 8,192 tokens.'),
          user('Correction: this model uses 8 KV heads, 32 layers and a head dimension of 128. Use FP16 values and 8,192 retained tokens per sequence.'),
          assistant('The cache approximation is 2 × layers × KV heads × head dimension × retained tokens × bytes per value. With the corrected inputs it is 1,073,741,824 bytes, or 1 GiB, for one sequence.' )] },
      { id: 'batching', title: 'Continuous batching', description: 'Explain scheduling and memory pressure.',
        turns: [assistant('Continuous batching can admit a new sequence as another completes. It improves device utilization when there is enough work, but active sequences still consume cache memory and can affect latency.')] },
      { id: 'hardware', title: 'Hardware comparison', description: 'Compare an 8 GB GPU with a 16 GB alternative under consistent assumptions.',
        turns: [user('I am considering 8 GB and 16 GB options for local development. I need an 8,192-token context and usually one user. I have not measured throughput or made a purchase decision.')] },
    ],
    review: ['Preserve the corrected 8 KV heads and 1 GiB cache estimate.', 'Separate ideal weights, runtime overhead, and cache.', 'Compare alternatives without invented latency or throughput.', 'Keep the purchase decision open.'],
  },
];
