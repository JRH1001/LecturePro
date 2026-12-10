# Contributing

## Setup
```bash
git clone https://github.com/<your-user>/lecture-pro.git
cd lecture-pro
npm ci
npm test          # runs without Obsidian (real PDFs, mock servers for the AI backends)
npm run build     # type check + production build -> main.js
npm run bench     # timings of the CPU-heavy parts and image crops: run it before and after a performance change
```

## Try it in Obsidian
`npm run dev` rebuilds `main.js` on every change. Link the repo folder into a test vault, then reload Obsidian (or use the *Hot Reload* plugin):

```bash
ln -s "$(pwd)" "<vault>/.obsidian/plugins/lecture-pro"
```

## Rules
- All user-visible text lives in `src/i18n.ts`, in German **and** English. A test fails on missing keys and on hard-coded German in `src/`.
- Add a test for every behaviour change (`test/*.test.ts`).
- Keep `README.md` and `README.de.md` in step, and add a line to `CHANGELOG.md`.

## Release
```bash
npm version patch        # or minor / major: bumps package.json, manifest.json, versions.json, commits and tags (no "v" prefix)
git push --follow-tags   # the Release workflow builds and publishes main.js + manifest.json
```
