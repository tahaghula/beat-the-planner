# Working on this project

[CONTRIBUTING.md](CONTRIBUTING.md) says how to run and change it, [docs/how-it-was-measured.md](docs/how-it-was-measured.md) what the numbers mean.

## Code Review Rules

- Treat it as P1 when text in `src/engine.mjs` says something about a plan that the measured plan doesn't show. Safe path: `test/facts.mjs` checks the claim.
- Treat it as P1 when something a finished or failed database sends can still change the screen or the score. Every start has its own `signal` in `boot()`, and timers and callbacks check it.
- Treat it as P1 when a round's options change but `SAVE` in `src/app.mjs` keeps its number. Old saved games would point at the wrong options.
