# gate worker

Optional Cloudflare Worker in front of loader delivery. It only issues
gate tickets and proxies to the origin; all key/HWID checks still happen
on the main server. If it's down, bootstraps fall back to the direct path.

Deploy `worker.js`, set `GATE_SECRET` / `WORKER_SHARED_SECRET` /
`ORIGIN_BASE` on the worker, and the matching values plus
`WORKER_BASE_URL` on the main server. Unset `WORKER_BASE_URL` to disable.
