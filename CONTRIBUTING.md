# Contributing

The most useful thing is a round where the game says something false about PostgreSQL. Please [open an issue](https://github.com/tahaghula/beat-the-planner/issues/new) with the query and what you expected.

## Changing the code

```
npm ci --ignore-scripts
npm test        # the facts, the build, whole games and one check per behaviour
npm run docs    # links and counts on the pages match the project
```

- Run one behaviour check after a build with `node test/behaviour.mjs "Beat the Planner.html" "double tap"`. The last part is any piece of its name.
- The browser tests need about 1.5 GB of free memory. Set `CHROME_PATH` if Chrome isn't found.
- When a round's options change, update `test/expected.json` and the table in [docs/how-it-was-measured.md](docs/how-it-was-measured.md), and raise the number in `SAVE` in `src/app.mjs`. Otherwise a saved game points at the wrong options.
- After a change of look, run `node scripts/share.mjs` and build again. It redraws the picture for shared links.
- For a bug, add a check that fails without the fix.
