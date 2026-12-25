#!/bin/sh
# An axe check and a screenshot of every story, in the image that CI uses: text is drawn
# differently on every system. `npm run test:stories -- --update-snapshots` takes them anew.
set -eu
cd "$(dirname "$0")/.."
npm run storybook:build
version=$(node -p 'require("@playwright/test/package.json").version')
exec docker run --rm --ipc=host -v "$PWD":/web -w /web "mcr.microsoft.com/playwright:v$version-noble" \
  npx playwright test --config playwright.stories.config.ts "$@"
