# Minimal Implementation — @beesolve/packages

Add the smallest amount of code that does the task. Wiring an existing package into another is not an invitation to design a layer around it. The main failure to avoid is adding abstractions the task does not need.

## No needless abstraction

- Do not create a file for a helper with one caller. Define it in the file that calls it, below the exported members.
- Do not add factories, wrappers, classes, singletons or injected-dependency seams. Call the real API directly. This includes seams that exist only so a unit test can reach the code: if the code is trivial, keep it inline and untested, or test it through the real entry point.
- Do not extract a constant or type into its own file to avoid a dependency. Remove the dependency from the data instead (for example, drop a payload field nobody reads).
- A small feature adds at most one new source file, and only when two runtimes must share it (for example a channel definition imported by both Lambda and browser).
- Add a prop or option only when the user needs to choose. Otherwise use a default.

## Before writing code

- Read the dependency's own docs (`DOCS.md`, how-to guides) and the code that already does something similar, then write down the shortest path. For a "use package X in app Y" task that is usually: one construct call, one publish or subscribe call, one env var.
- If a change in a package the user did not name looks required (a bug, a missing option), ask first and offer options. Editing it after the user agrees is fine.

## Reusable UI behavior

- A behavior used by a component (subscribe, poll, observe) belongs in one small `*.svelte.ts` function the component calls during initialization, not inline in a `$effect` in the page. This is the one place a single-caller helper is wanted, because the lifecycle cleanup travels with it.
- Keep it app-local. Promoting it to a published package or a docs example is the user's call.

## Checkpoint

Before finishing, list the new files. For each one, name the second caller or the second runtime that needs it. If there is none, fold it into its caller.

## Reference case: dashboard live job status

The first attempt for "show job status live in the dmarc dashboard" added needless abstractions: a notifier factory in its own file with its own test, a `jobKinds.ts` split out only to keep the browser bundle clean, a user-id mapping file in auth-service, and a client singleton module. The version that was kept needed one new source file (`dmarc-consumer/realtime.ts`, the channel), a 10-line inline publish in `tasks.ts`, one construct block in `cdk.ts`, and one `subscribeRealtime` function for the page.
