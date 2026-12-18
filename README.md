# TruAgent

[Visit the site](https://truagent-world.github.io/) · [Explore case studies](https://truagent-world.github.io/TruLab.html#exploration) · [Trace Viewer](https://truagent-world.github.io/viewer/) · [Handbook](https://truagent-world.github.io/handbook.html)

TruAgent lets you study how agents work together in a shared environment. This site presents seven Open Library case studies with interactive replays and 40 recorded traces. You can explore them in your browser without installing anything or providing an API key.

## Explore a recorded experiment

Start with [Do I need one agent or a team?](https://truagent-world.github.io/case.html?id=team-size). Watch the replay, then scroll to **Trace** and use the **Run** menu to switch between **One generalist** and **Five generalists**. Select an event to inspect what an agent did.

Other studies ask whether [another agent can take over after a failure](https://truagent-world.github.io/case.html?id=handoff) and [how agents respond when sources disagree](https://truagent-world.github.io/case.html?id=uncertainty).

## Work with your own runs

To inspect an existing run, open the [Trace Viewer](https://truagent-world.github.io/viewer/) and select **Import trace** to load a local JSON or JSONL file.

GitHub Pages serves recorded experiments only. To run agents or save scenarios and cases, follow the [Handbook setup guide](https://truagent-world.github.io/handbook.html#guide/setup) to start TruLab locally.

## Publishing

This repository hosts a static snapshot of the TruAgent frontend. GitHub Pages serves the root of `main` without a build step. When refreshing the snapshot, keep this README and the empty `.nojekyll` file.
