const lifeMs = Number(process.env.STUB_LIFE_MS || 30);
const exitCode = Number(process.env.STUB_EXIT_CODE || 1);

console.log(`[stub] up pid=${process.pid} life=${lifeMs} code=${exitCode}`);

process.on("SIGTERM", () => {
  console.log("[stub] SIGTERM received, exiting 0");
  process.exit(0);
});

setTimeout(() => process.exit(exitCode), lifeMs);
