// Run the reconnect invariant in CI without running the remaining benchmarks.
process.env.WISP_B5_ONLY='1';
await import('./p00.mjs');
