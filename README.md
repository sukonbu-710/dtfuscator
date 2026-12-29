# DT // FUSCATOR

Lua / Luau obfuscator for Roblox scripts. This used to run as a free
hosted service (obfuscator.jp), but I shut it down, so the source is here.

The idea was simple: most obfuscators are paid and restricted, and I
wanted one that anyone could use for free.

## What's in here

- `server.js` - the site and API (accounts, loader/key management)
- `bot/` - Discord bots
- `engine-own/` - obfuscation engine. Performance is an AST transform,
  Maximum is a register VM
- `shared/` - loader generation, key delivery, VM packaging
- `native/` - Rust versions of the engine (JS fallback if not built)
- `assets/antitamper.lua` - AntiTamper runtime
- `public/` - frontend
- `worker/`, `workers/keyshare/` - optional Cloudflare Workers pieces
- `supabase/` - schema, if you want the DB instead of file storage
- `tests/` - tests

## Running it

Node 18+. Rust only if you want the native engine.

```
npm install
cp .env.example .env
cp config.example.json config.local.json
npm start
```

Fill in your own Discord app / secrets in `.env`. Nothing from the
production service is included.

`npm run bot` runs the Discord bot, `npm run merged` runs both.

## Notes

- Maximum output is a VM with server-assisted sequential key delivery,
  Performance is lighter and weaker. AntiTamper is in `assets/`.
- Since this source is public now, the protection design is fully
  readable. Old distributed scripts should be treated accordingly.
- No support, no warranty. It is what it is.

## License

MIT. Keep the copyright/license notice, commercial use is fine,
paid services built on this are fine too. See `LICENSE`.
