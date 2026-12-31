export const topics = [
  ['Can I run a 70B model locally?', [
    ['Model Parameters', 'What does 70B measure?', 'It counts approximately 70 billion learned scalar values. The count is independent of the representation used to store each value.'],
    ['Floating Point Precision', 'How much space do FP16 and BF16 use?', 'Both use two bytes per scalar. FP16 has more fraction bits while BF16 has a wider exponent range. Both give a theoretical 140 GB for 70 billion weights.'],
    ['Model Memory Footprint', 'If INT4 is 35 GB, can any system with 35 GB free run it?', 'No. The 35 GB estimate covers only packed weights. Quantization metadata, runtime buffers, the KV cache and allocations for other processes increase the working set. A 64 GB Mac may fit a particular model and context, but test peak usage.'],
  ]],
  ['Understanding quantization', [
    ['Quantization', 'Would INT4 be twice as fast as INT8?', 'There is no fixed speed ratio. INT4 and INT8 require different representations, packing and scales. Accuracy can change, and the cost of unpacking and the available operators depend on the target. Compare the actual artifact and workload.'],
    ['Weight-only Quantization', 'Does quantizing weights also shrink activations?', 'Weight-only quantization changes the stored weights. The operator can still compute with higher precision activations. It does not imply a quantized KV cache.'],
  ]],
  ['Why is my GPU slow despite high TFLOPS?', [
    ['Compute Throughput', 'Should I rank cards by peak TFLOPS?', 'Peak arithmetic throughput describes a particular numeric format and workload. A decoder waiting on weight loads cannot use that rate. Compare sustained generation and time to first token separately.'],
    ['Memory Bandwidth', 'What ceiling does 800 GB/s imply if decoding reads 40 GB per token?', 'The idealized bandwidth ceiling is 800 / 40 = 20 tokens/s. This assumes sustained peak bandwidth and ignores extra traffic, execution overhead, interconnect transfers and cache reuse. It is not a measured benchmark.'],
    ['Arithmetic Intensity', 'How do I tell whether an operation is memory limited?', 'Estimate operations per byte transferred at the memory level under study. Compare it with peak operations per second divided by bytes per second. A low ratio points toward bandwidth limits.'],
  ]],
  ['What actually happens during LLM inference?', [
    ['Transformer Inference', 'Which stages contribute to response time?', 'Prefill processes the prompt and constructs the initial cache. Decode extends the sequence one token at a time. Time to first token and steady generation speed describe different parts of the response.'],
    ['Prefill', 'Why does prompt processing use larger matrix operations?', 'The input tokens are already known. Each layer can process many positions together while the causal mask prevents a position from attending to a later position.'],
    ['Decode', 'Why does batch-one generation feel different?', 'Each new token depends on the previous result. A small operation can still read much of the model from device memory. In that case bandwidth helps more than additional peak compute.'],
    ['Attention', 'What does causal attention retain?', 'A query compares with keys from allowed positions and uses the resulting weights to combine values. A causal mask excludes future positions.'],
  ]],
  ['Where is the KV Cache stored?', [
    ['KV Cache', 'What is the cache size for 80 layers, 8 KV heads, dimension 128 and 8192 tokens?', 'For one sequence and two-byte elements, multiply 2 for keys and values by 80 × 8 × 128 × 8192 × 2 bytes. The result is 2.5 GiB before allocation overhead. Device memory is typical, although some runtimes support offloading.'],
    ['Context Length', 'What happens if I double the cached context?', 'With fixed layers, head shape and cache precision, doubling cached tokens doubles cache bytes for that sequence. Use the actual cached length and sum over requests with different lengths.'],
    ['Grouped-Query Attention', 'Why are KV heads different from query heads?', 'Multiple query heads can share a key-value head. Fewer KV heads reduce cache size relative to one KV head per query head, all else equal.'],
  ]],
  ['Apple Silicon and unified memory', [
    ['Apple Silicon', 'How does the GPU get access to model buffers?', 'The CPU and GPU can address memory in the same system pool. This can avoid duplicate copies, although operating system allocations reduce usable capacity.'],
    ['Unified Memory', 'Can my process allocate every installed byte?', 'Installed capacity is not the application budget. Leave room for the operating system and other processes. Observe memory pressure during model load and steady use.'],
    ['MLX', 'What runtime would I try on this Mac?', 'MLX is an array framework for Apple Silicon. Test a compatible checkpoint and measure load time and sustained generation for the specific backend.'],
  ]],
  ['NVIDIA and the CUDA ecosystem', [
    ['NVIDIA CUDA', 'What does CUDA provide beyond a compiler?', 'It provides a GPU programming model and runtime. Libraries and framework backends ship optimized operators for supported devices. Kernel code still needs tuning for data movement and work distribution.'],
    ['GPU Memory Hierarchy', 'Why stage a tile in shared memory?', 'Threads in a block can reuse data in on-chip shared memory instead of issuing repeated global memory loads. Tile size, bank conflicts and synchronization can affect the result.'],
    ['Tensor Cores', 'Do tensor units accelerate every operation?', 'They accelerate supported matrix operations and numeric formats. Loads, indexing and incompatible operators can still limit a workload.'],
    ['Kernel Optimization', 'What should I inspect before tuning a kernel?', 'Profile memory transactions, occupancy, synchronization and time spent per operator. Verify the math against a reference implementation before comparing timing.'],
  ]],
  ['AMD and ROCm', [
    ['AMD ROCm', 'Can I assume a CUDA workload will run unchanged?', 'Check compatibility of the GPU, operating system, framework, operators and quantized checkpoint. A portable source path may still need a different kernel implementation and tuning.'],
    ['Software Ecosystem', 'What would make a backend acceptable?', 'The required model, format, operators, supported runtime versions and reproducible deployment must work. Record fallback behavior and the effort to maintain a working stack.'],
  ]],
  ['Tenstorrent and Tensix architecture', [
    ['Tenstorrent', 'How would I evaluate the accelerator?', 'Start with the exact model and runtime support. A small prototype can show compilation, operator coverage and validation costs before buying hardware.'],
    ['Tensix Architecture', 'What is in a Tensix core?', 'A Tensix core combines compute units with local SRAM and programmable control. Cores communicate over an on-chip network. The programming model exposes transfers instead of treating all memory as equally close.'],
    ['Explicit Data Movement', 'How do tiles arrive at the compute unit?', 'A program schedules reads, computation and writes. Buffers can let transfers overlap computation. Measure pipeline stalls before increasing tile sizes.'],
  ]],
  ['How does vLLM work?', [
    ['vLLM', 'What does an inference server manage?', 'It admits requests, schedules work, allocates cache blocks and streams results. Benchmark latency, concurrency and aggregate throughput together.'],
    ['PagedAttention', 'What problem do cache pages address?', 'Blocks let the runtime allocate and reuse cache space as requests grow and finish instead of requiring a contiguous reservation for every request. Block tables map logical positions to allocated storage.'],
    ['Continuous Batching', 'Do new requests wait for the full batch to finish?', 'A scheduler can admit new requests between steps and release finished requests. Choose admission limits so that a busy server does not cause unacceptable queue delay.'],
    ['Concurrent Users', 'What does concurrency mean for this test?', 'Use simultaneous active requests with specified prompt and completion lengths. Report queue delay and generated tokens per second for the whole server and each request.'],
  ]],
  ['Consumer GPU versus inference server', [
    ['Memory Capacity', 'What should I record besides installed memory?', 'Record the peak working set and memory available to the process. Include model allocations, serving buffers and enough margin for transient peaks.'],
    ['Throughput vs Latency', 'Can a server deliver more tokens overall but feel slower?', 'Yes. Aggregate tokens per second counts all requests. A person sees queue delay, time to first token and time between their own tokens. Report tail latency as well as an average.'],
    ['Inference Economics', 'How can I estimate cost without current prices?', 'Use hypothetical inputs. A system costing two dollars per hour and delivering 360,000 tokens in that hour costs about 5.56 dollars per million tokens, before other costs. Idle time changes the effective rate.'],
  ]],
  ['What hardware should I actually buy?', [
    ['Hardware Selection', 'Can I choose a machine now?', 'Keep the purchase open. Define model size, target precision, context length, concurrency, memory bandwidth, supported software and development effort. Validate each candidate on the same workload before comparing costs.'],
  ]],
] as const;

export const branches = [
  [1, 'Why can a quantized model be slower?', 'Unpacking and conversion can dominate small operations. Measure the same prompt and output lengths on a supported operator before attributing the result to precision.'],
  [3, 'Why can prompts be faster per token?', 'Several known positions can be processed together. Autoregressive output positions are only known after earlier steps complete.'],
  [4, 'Can I reuse the cache between conversations?', 'Reuse requires a matching prefix under the same model configuration and positions. Keep unrelated users isolated and invalidate entries after a model change.'],
  [6, 'What does optimizing a GPU kernel involve?', 'Use a correctness reference, tune tile sizes and memory layout, then confirm the performance change with profiling.'],
  [8, 'Can an existing CUDA binary run on Tensix?', 'It targets a different instruction set and runtime. Port the operation to the target tools, validate outputs and profile data transfers.'],
  [9, 'Could I write a minimal inference engine?', 'Start with a single request and a reference decoder. Add a cache allocator, then admission and scheduling. Test separately before combining those changes.'],
] as const;

export const discoveries = [
  ['Quantization', 'Memory Bandwidth', 'Reduces weight traffic', 'Smaller packed weights can reduce bytes read at each decode step even when the uncompressed model already fits.'],
  ['Tensix Architecture', 'GPU Memory Hierarchy', 'Expose on-chip locality', 'Local SRAM and shared memory both make it possible to stage reused tiles near compute, with different control and synchronization models.'],
  ['KV Cache', 'Hardware Selection', 'Adds a variable working set', 'The same weights can fit on two systems, yet only one may have capacity for the intended context and concurrency.'],
  ['Continuous Batching', 'Arithmetic Intensity', 'Increases reuse per weight read', 'Processing several sequences together can amortize weight reads over more arithmetic.'],
  ['Quantization', 'Kernel Optimization', 'Changes the bottleneck to profile', 'Lower storage precision can change the relative costs of data movement and unpacking.'],
  ['Unified Memory', 'KV Cache', 'Share the system memory budget', 'Weights, cache growth and other allocations compete for the same pool on a unified-memory system.'],
  ['Tensix Architecture', 'Software Ecosystem', 'Adds porting work', 'An explicit transfer model can require new operator code and validation even when the mathematical model is unchanged.'],
  ['Prefill', 'Hardware Selection', 'Changes long-prompt priorities', 'A long-document workload may be sensitive to time to first token even on hardware that decodes quickly.'],
  ['Continuous Batching', 'Inference Economics', 'Can lower cost per token', 'More completed tokens per hour can lower unit cost when enough requests arrive to keep the scheduler busy.'],
  ['PagedAttention', 'Context Length', 'Accommodates variable allocations', 'Page allocation can limit fragmentation when long and short requests overlap.'],
] as const;

export const relations = [
  ['Quantization','Model Memory Footprint','Reduces packed weight storage'], ['Context Length','KV Cache','Increases cache bytes'],
  ['Grouped-Query Attention','KV Cache','Reduces cache head count'], ['Transformer Inference','Prefill','Begins with'],
  ['Transformer Inference','Decode','Continues with'], ['Decode','Memory Bandwidth','Can be limited by'],
  ['PagedAttention','KV Cache','Manages allocation of'], ['Continuous Batching','Concurrent Users','Schedules work for'],
  ['Apple Silicon','Unified Memory','Provides'], ['MLX','Apple Silicon','Targets'],
  ['Tenstorrent','Tensix Architecture','Develops'], ['NVIDIA CUDA','Kernel Optimization','Provides tools for'],
  ['Hardware Selection','Software Ecosystem','Depends on'], ['Model Parameters','Model Memory Footprint','Sets the weight count for'],
  ['Floating Point Precision','Model Memory Footprint','Sets the bytes per weight for'], ['Weight-only Quantization','Quantization','Applies to weights only'],
  ['Prefill','Attention','Applies a causal mask in'], ['Attention','KV Cache','Uses stored keys and values from'],
  ['Compute Throughput','Arithmetic Intensity','Sets the compute side of'], ['Tensor Cores','Compute Throughput','Accelerate supported matrix work'],
  ['GPU Memory Hierarchy','Kernel Optimization','Guides tile placement in'], ['Tensix Architecture','Explicit Data Movement','Exposes'],
  ['vLLM','Continuous Batching','Schedules with'], ['vLLM','PagedAttention','Manages cache with'],
  ['AMD ROCm','Software Ecosystem','Requires operator compatibility in'], ['Concurrent Users','Throughput vs Latency','Changes the load for'],
  ['Throughput vs Latency','Inference Economics','Sets the useful capacity for'], ['Memory Capacity','Hardware Selection','Constrains'],
  ['Memory Bandwidth','Hardware Selection','Influences'], ['Model Memory Footprint','Memory Capacity','Consumes part of'],
] as const;

export const noteTopics = [
  ['What determines whether a model fits in memory?', 'Model Memory Footprint', 'Floating Point Precision', 'Memory Capacity'],
  ['What happens during inference?', 'Transformer Inference', 'Prefill', 'Decode', 'Attention'],
  ['Why memory bandwidth matters', 'Memory Bandwidth', 'Arithmetic Intensity', 'Compute Throughput'],
  ['Quantization and its trade-offs', 'Quantization', 'Weight-only Quantization', 'Kernel Optimization'],
  ['Understanding the KV Cache', 'KV Cache', 'Context Length', 'Grouped-Query Attention'],
  ['Comparing accelerator architectures', 'Apple Silicon', 'MLX', 'NVIDIA CUDA', 'AMD ROCm', 'Tensix Architecture', 'Explicit Data Movement'],
  ['From personal inference to multi-user serving', 'vLLM', 'PagedAttention', 'Continuous Batching', 'Throughput vs Latency', 'Inference Economics'],
  ['Choosing hardware for my workload', 'Hardware Selection', 'Software Ecosystem', 'Concurrent Users'],
] as const;
