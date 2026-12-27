# Lessons

**The planner is hard to beat, until its assumption breaks.** In the prototype Postgres picked the right index with 20,000 rows and the wrong one with 50,000. It assumes matching rows are spread evenly, so with a `LIMIT` it expects to stop early. Put all the matches at the end and it reads nearly everything first.

**Pages make a fairer score than milliseconds.** Times changed with every run and every machine. Page counts came out the same each time, in Node and in every browser.

**A database backup carries its history.** The ready-made database was a 9 MB download, and 4 MB of that was PostgreSQL's write-ahead log, which it only needs from the last checkpoint on. The build now drops the rest, then compares all 50,000 rows with the original before it accepts the file.

**One big file is fine on a disk and wrong on the web.** The first version was a single 21 MB page. The web version is a small page that lets you play round 1 while the database downloads behind it.

**An animation is a place for bugs.** The result waits until the taxi has reached its lane. If the database crashed in that half second, the late result could overwrite the error and freeze the game. Now every start of the database has its own marker, and anything a dead one still sends is ignored.

**A test can depend on the speed of the computer.** The test for that crash failed on a busy laptop: the database was slower than the animation, so the crash came too late to matter. It now crashes at the same moment in the sequence, however long that takes.

**A tidy dark page says nothing.** The first look was dark, neat and could have belonged to any website. The second started from the subject: an index is a lane, a page visit is distance.
