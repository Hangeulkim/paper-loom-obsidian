# Provenance

- Base: https://github.com/TheR4iner/obsidian-citation-graph
- Revision: eac93a77eba4a18d97d75f43d6500432324f8044
- License: MIT. Original copyright notice retained in LICENSE.
- Reused at runtime: src/notes/literature.ts sanitization, src/canvas/builder.ts and layout.ts, upstream types and supporting utilities.
- New work: src/main.ts, src/loom/*, appended Paper Loom styles, manifest/package changes.
- Original modules/tests retained for reference. src/upstream-main.ts is not the deployed entry point.
- Reference Map was inspected, but GPL source was not copied.
- No third-party personal conversation or API key is included in install/source archives.

Primary integration documentation:
- https://docs.obsidian.md/Home
- https://developers.openai.com/api/docs/guides/text
- https://platform.claude.com/docs/en/api/messages/create
- https://docs.openalex.org/
- https://europepmc.org/RestfulWebService

Moonlight import was verified against the visible Download and Discussion Copy controls on https://www.themoonlight.io/. No private API, credentials extraction, or browser database scraping is used.

## Additional dependency (September 30 implementation)

- Mozilla PDF.js `pdfjs-dist` 6.3.289, Apache-2.0, installed from npm and pinned in pnpm-lock.yaml.
- PDF.js renderer, text layer, and embedded module worker are bundled locally; no PDF is sent to a CDN.
- Upstream: https://github.com/mozilla/pdf.js
- The Apache license and text-layer CSS notice are included in THIRD_PARTY_LICENSES.md.
