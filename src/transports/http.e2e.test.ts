// Runs http.e2e.ts in a child `bun test` process. Other test files call
// mock.module (express, the SDK transport, node:fs/promises) and bun does not
// undo those mocks between files, so the e2e suite needs a clean process.
import { test, expect } from "bun:test";
import * as path from "path";

test("POST /mcp e2e suite passes in a clean bun process", () => {
  const result = Bun.spawnSync(
    [process.execPath, "test", "./src/transports/http.e2e.ts"],
    {
      cwd: path.resolve(import.meta.dir, "..", ".."),
      stdout: "inherit",
      stderr: "inherit",
    }
  );
  expect(result.exitCode).toBe(0);
}, 120_000);
