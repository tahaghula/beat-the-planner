# How it was measured

Every number in the game comes from a real PostgreSQL while you play. Nothing is looked up.

## The database

[PGlite](https://pglite.dev) 0.6.4 is PostgreSQL 19 compiled to run in a web page. The table holds one made-up year of a toll bridge: 50,000 trips on exactly 1,000 pages of 8 kB. The generator in [src/data.mjs](../src/data.mjs) uses a fixed seed, so everyone plays on the same rows. The statistics are taken from every row, so the planner's estimates never change either.

## The score

1. Create the index inside a transaction.
2. Run the query once to warm up.
3. Run it again with `EXPLAIN (ANALYZE, BUFFERS)` and take shared hits plus shared reads from the top of the plan.
4. Roll the index back, so the next option starts clean.

That sum is the number of page visits. A page visited twice counts twice, so a plan can score more than the table has pages. Time isn't the score: it changes from run to run, and page visits don't.

## The results

Page visits per option. In rounds 1 to 6 the last column is Postgres with no index, in rounds 7 and 8 it is Postgres with both indexes to choose from.

| Round | Option 1 | Option 2 | Option 3 | Postgres |
|---|---|---|---|---|
| 1. Find up to 10 recent trips for one car. | Crossing time: 1,000 | License plate: 10 | Time, then plate: 201 | 1,000 |
| 2. Now find the last 10 trips for the shuttle. | Crossing time: 6 | License plate: 986 | Type, then time: 1,000 | 1,000 |
| 3. Find every trip in a two-hour window. | Plate, then time: 183 | Type, then time: 23 | Payment, then time: 7 | 1,000 |
| 4. Find an account with mixed capitalization. | Email as entered: 1,000 | Lowercase email: 20 | Email, then time: 1,000 | 1,000 |
| 5. Add up the tolls charged to cars. | Type, then toll: 37 | Vehicle type: 1,000 | Toll, then type: 44 | 1,000 |
| 6. Count truck trips since March. | Vehicle type: 939 | Time, then type: 163 | Type, then time: 11 | 1,000 |
| 7. Find the five newest unpaid trips. | Payment status: 22 | Crossing time: 3 | Full table scan: 1,000 | 3 |
| 8. Beat Postgres to the five oldest unpaid trips. | Payment status: 22 | Crossing time: 1,116 | Full table scan: 1,000 | 1,116 |

In round 8 Postgres picks the time index and visits 1,116 pages, where the payment index needs 22. It expects the 501 unpaid trips to be spread over the year, and they all fall in the last eight days.

## Repeat it

```
npm ci --ignore-scripts
npm test
```

`test/facts.mjs` measures all of it in Node, `test/game.mjs` plays whole games in Chrome and compares each count with [test/expected.json](../test/expected.json). `npm run docs` fails when this table and that file disagree.

## Limits

- Fewer page visits means less work by this measure. It doesn't always mean faster.
- Creating an index costs nothing here. In a real database it takes space and slows down writes.
- One table, one user and a warm cache. A busy production database can behave differently.
- Played to the end in Chrome, Firefox and WebKit, and tried on an iPhone 13 Pro. Not tested with a real screen reader or on an old phone. Chrome uses about 450 MB of memory for it.
