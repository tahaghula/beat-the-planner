# Beat the Planner

**[Play it in your browser](https://tahaghula.github.io/beat-the-planner/)**

Can you pick a better index than PostgreSQL? Eight rounds, one query each. You choose the index, a real PostgreSQL runs it in the page, and the fewest page visits wins the star. In round 8 you play against the planner, the part of Postgres that normally picks for you.

![A taxi drives into the lane of the chosen index, then four cars drive as far as each index had to read](docs/game.gif)

No account, no tracking, no server. The page is small and round 1 is playable while the database, about 11 MB, downloads.

## What is real

- The database is PostgreSQL 19, running in the page through [PGlite](https://pglite.dev).
- Every count comes from `EXPLAIN (ANALYZE, BUFFERS)` on 50,000 made-up trips. [How it was measured](docs/how-it-was-measured.md) has the method, all the results and the limits.
- Each result has the full execution plan behind it, to open and check.

<details>
<summary>Why Postgres loses round 8 (spoiler)</summary>

The query wants the five oldest unpaid trips. Postgres has an index on time and one on payment. It expects the 501 unpaid trips to be spread over the year, so it walks through time and plans to stop early. They all fall in the last eight days. It visits 1,116 pages, where the payment index needs 22. An index on both columns takes 3.

</details>

## What it doesn't do

It teaches how to choose an index for one query. It leaves out what indexes cost in a real database (space and slower writes), and it never claims that fewer pages always means faster.

## Run it yourself

You need Node.js 22 or newer and Chrome.

```
npm ci --ignore-scripts
npm run build
npm test
```

The build writes `site/`, which is the web version, and `Beat the Planner.html`, one file that plays offline in Chrome. Safari only runs the web version.

| File | What it holds |
|---|---|
| `src/engine.mjs` | The rounds, their explanations and the measuring |
| `src/app.mjs` | The game |
| `src/game.css` | The look, taxi and cars included |
| `src/data.mjs` | The generator for the 50,000 trips |
| `scripts/build.mjs` | The build |

[Lessons](docs/lessons.md) has what went wrong on the way. To change something, start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

The code is [MIT](LICENSE). PGlite, PostgreSQL and the fonts Overpass, Overpass Mono and Doto keep their own licences, which are in the game under "How scoring works".
