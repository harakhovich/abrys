# Documentation

| Area | What it contains |
|---|---|
| [README.md](../README.md) | Install, run, providers, troubleshooting |
| [design/Home.md](design/Home.md) | Current product and design specification |
| [roadmap/Local Inference.md](roadmap/Local%20Inference.md) | Future local models on Apple Silicon |
| [research/learning-science-sources.md](research/learning-science-sources.md) | Verified learning-science and AI-cognition sources |
| [DEVIATIONS.md](DEVIATIONS.md) | Implementation choices that differ from the design |

The design specification is the source of truth for product behavior. It is written for contributors who need to understand the rules before changing code, not as a user manual.

## Conventions

- Design notes use wiki-links such as `[[Context Manager]]` and live in `docs/design/`.
- Each note has `title`, `tags`, `status`, and `related` frontmatter.
- `status: accepted` means the note describes the current product.
- Future work belongs in `docs/roadmap/`, not in the current design.
- Root [AGENTS.md](../AGENTS.md), [ARCHITECTURE.md](../ARCHITECTURE.md), and [DESIGN.md](../DESIGN.md) are the entry points for code changes.
- `AGENTS.md` is the single source of agent instructions. Tool-specific files such as `CLAUDE.md` or `.cursorrules` only point to it.
