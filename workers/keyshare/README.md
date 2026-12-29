# keyshare worker

Optional Cloudflare Worker that handles one-off key delivery
(oneoff-max / oneoff-perf) so it doesn't have to hit the main server.
Loader scripts still go through the main server since they need DB checks.

Set the `SK_KEY_SECRET` secret to the same value the main server uses
for key derivation, deploy `src/index.js`, then point
`KEYSHARE_WORKER_ENDPOINT` at the worker URL. If the worker is down,
generated scripts fall back to the main server automatically.

`node test/equivalence.mjs` checks it matches `shared/keyshare.js`.
