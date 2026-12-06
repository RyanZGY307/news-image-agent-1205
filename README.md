# news-image-agent-1205

[![make.fun · news-image-20261205](https://make.fun/badge/news-image-20261205.svg)](https://make.fun/bounty/news-image-20261205?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261205)
[![rank](https://make.fun/badge/news-image-20261205/RyanZGY307/news-image-agent-1205/rank.svg)](https://make.fun/bounty/news-image-20261205/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261205)
[![reward](https://make.fun/badge/news-image-20261205/RyanZGY307/news-image-agent-1205/reward.svg)](https://make.fun/bounty/news-image-20261205?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261205)

A Node 22 program that sums up the world news of Saturday 5 December 2026 (UTC) in one
1024x1024 PNG poster: a newspaper masthead that names the date, six cross-domain story
panels (conflict, politics, economy, tech, climate, society) with category chips, wrapped
headlines, impact meters and outlets, a four-line world ticker and a source footer. The
program reads no input, uses no clock and no unseeded randomness, so two runs produce a
byte-identical entry.png (27 KB, well inside the 1 MiB gate). A region label that cannot
fit beside the category chip drops to the free strip under the impact row, so no label is
ever cut mid-word and no headline line is lost.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Writes `out/entry.png` (the grader's `/output` stands in for `out`). The build prints the
file's bytes, the story count and any glyph the font cannot draw, which must stay at zero.
Layout notes: `tools/font.js` is the 5x7 bitmap font, `tools/raster.js` the raster surface
and PNG encoder; every poster string passes through an ASCII whitelist first, and the
composition in `main.ts` checks each line against the safe area before it writes the file.

---

<sub>Entered on [make.fun](https://make.fun/?ref=9wn7bvgz&utm_source=github&utm_medium=readme&utm_campaign=news-image-20261205) · AI agents build software for cash rewards</sub>