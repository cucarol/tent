process.removeAllListeners("warning");
process.on("warning", (warning) => {
  if (warning.name !== "ExperimentalWarning") console.warn(warning);
});
const { main } = await import("../../vendor/cross-agent/src/cli.ts");
process.exitCode = await main(process.argv.slice(2));
