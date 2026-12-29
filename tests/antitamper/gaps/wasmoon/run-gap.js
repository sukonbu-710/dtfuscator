const fs = require("node:fs");
const { LuaFactory } = require("wasmoon");

(async () => {
	const file = process.argv[2];
	const source = fs.readFileSync(file, "utf8");
	const factory = new LuaFactory();
	const lua = await factory.createEngine();
	try {
		await lua.doString(source);
	} catch (e) {
		console.log("WASMOON_ERROR: " + String(e && e.message ? e.message : e).split("\n")[0]);
	} finally {
		try { lua.global.close(); } catch {}
	}
})();
