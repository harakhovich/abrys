# Third-Party Notices

This file lists notable third-party components bundled with or suggested for use
with Abrys. Each component retains its own license. This is not an exhaustive
SBOM — for a full dependency graph run `bun pm view` / `cargo tree`.

## Runtime dependencies

| Package | Version constraint | License | Source |
|---------|--------------------|---------|--------|
| @tauri-apps/* (api, plugins) | ^2.x | Apache-2.0 / MIT | https://github.com/tauri-apps |
| React / React DOM | ^19.x | MIT | https://github.com/facebook/react |
| @tanstack/react-router / react-query | ^1.x / ^5.x | MIT | https://github.com/TanStack |
| pdfjs-dist | 5.4.x | Apache-2.0 | https://github.com/mozilla/pdf.js |
| mermaid | ^12.x | MIT | https://github.com/mermaid-js/mermaid |
| KaTeX | ^0.16.x | MIT | https://github.com/KaTeX/KaTeX |
| Shiki | ^4.x | MIT | https://github.com/shikijs/shiki |
| DOMPurify | ^3.x | Apache-2.0 | https://github.com/cure53/DOMPurify |
| vega / vega-lite / vega-embed | ^6.x / ^7.x | BSD-3-Clause | https://github.com/vega |
| zustand | ^5.x | MIT | https://github.com/pmndrs/zustand |

## Rust dependencies

| Package | License | Source |
|---------|---------|--------|
| tauri | Apache-2.0 / MIT | https://github.com/tauri-apps/tauri |
| sqlx | Apache-2.0 / MIT | https://github.com/launchbadge/sqlx |
| keyring | MIT / Apache-2.0 | https://github.com/hwchen/keyring-rs |
| tokio / serde / serde_json / thiserror | MIT / Apache-2.0 | crates.io |

## License texts

Full texts are available in each dependency's repository and in the installed
`node_modules/<pkg>/LICENSE` / Cargo registry cache.

*Generated: 2026-12-18. Update when bumping major dependency groups.*
