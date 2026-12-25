# Web benchmark

```sh
cd web && npm ci && npm run wasm && npm run build
BENCH=1 npx playwright test tests/bench.spec.ts          # -> bench/results/web.json
npm run lighthouse -- --write                             # -> bench/results/lighthouse.json
```

`bench/results/web.md` summarises both (scores in `bench/results/lighthouse.json`).
