#!/bin/sh
# Build refract-core and Rust's regex engine for the browser: web/src/wasm/ (generated,
# gitignored), and the list of what the site is made of (licences.json).
# Needs: rustup target add wasm32-unknown-unknown; cargo install wasm-bindgen-cli --version 0.2.130;
# npm ci in web/.
set -eu
cd "$(dirname "$0")/../.."
cargo build -p refract-wasm -p refract-rust-runner --target wasm32-unknown-unknown --profile wasm
for name in refract_wasm refract_rust_runner; do
  wasm-bindgen --target web --out-dir web/src/wasm --no-typescript \
    "target/wasm32-unknown-unknown/wasm/$name.wasm"
done
node web/scripts/licences.mjs
ls -l web/src/wasm/*_bg.wasm
