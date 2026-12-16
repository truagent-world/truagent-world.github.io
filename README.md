# TruAgent static showcase

**Live site:** <https://truagent-world.github.io/>

This repository publishes a static GitHub Pages snapshot of the TruAgent web UI: the homepage, the recorded Open Library case studies, the Trace Viewer, the User Guide, and the Quick Start preview.

It is a static snapshot of the TruAgent Frontend repository (`truagent-world/Frontend`). GitHub Pages serves this repository root from the `main` branch, and the empty `.nojekyll` file bypasses Jekyll processing. There is no build step.

## What works here

- Homepage, User Guide and the seven recorded Open Library case studies
- The 40 recorded Open Library traces, plus the synthetic Viewer examples
- Quick Start's offline Open Library preview and its 18 bundled case templates
- Trace Viewer import and display of local JSON/JSONL trace files

## What needs the TruLab backend

Browsing the live Scenario catalog, saving Scenarios/Cases, running agents and generating new run traces require the TruLab web backend. Quick Start shows an offline-preview notice on this static deployment.

## Updating the snapshot

Update from the Frontend repository and redeploy the repository root. The `.nojekyll` file and this deployment README are Pages-only files; keep them when refreshing the snapshot.
