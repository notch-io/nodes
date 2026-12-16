import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import codeNode from "../code/index.ts";

describe("code node (T-005)", () => {
  it("executes via process.execPath + BUN_BE_BUN=1 even with empty PATH and does not leak host secrets", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "notch-code-test-"));
    const prevSecret = process.env.NOTCH_TEST_SECRET_DO_NOT_LEAK;
    process.env.NOTCH_TEST_SECRET_DO_NOT_LEAK = "super-secret-value";

    try {
      const controller = new AbortController();
      const ctx = {
        getInputData: () => [{ json: { x: 21 } }],
        getNodeParameter: <T>(name: string, _idx: number, fallback?: T): T => {
          if (name === "jsCode") {
            return "return [{ doubled: items[0].json.x * 2, leaked: process.env.NOTCH_TEST_SECRET_DO_NOT_LEAK ?? null }];" as T;
          }
          if (name === "timeoutMs") return 5000 as T;
          return fallback as T;
        },
        getAbortSignal: () => controller.signal,
      };

      const result = await codeNode.execute!.call(ctx as never);
      expect(result[0]?.[0]?.json).toEqual({ doubled: 42, leaked: null });

      // Compiled binary smoke with empty PATH
      const scriptPath = join(tempDir, "entry.ts");
      const binPath = join(tempDir, "code-runner");
      const codeIndexPath = join(import.meta.dir, "../code/index.ts");
      await Bun.write(
        scriptPath,
        `import codeNode from ${JSON.stringify(codeIndexPath)};
const ctx = {
  getInputData: () => [{ json: { v: 7 } }],
  getNodeParameter: (name: string) => name === "jsCode" ? "return [{ ok: items[0].json.v + 1 }];" : 5000,
  getAbortSignal: () => new AbortController().signal,
};
const out = await codeNode.execute.call(ctx);
console.log(JSON.stringify(out[0][0].json));
`,
      );

      const buildProc = Bun.spawn(
        [
          process.execPath,
          "build",
          scriptPath,
          "--compile",
          "--no-compile-autoload-dotenv",
          "--no-compile-autoload-bunfig",
          "--outfile",
          binPath,
        ],
        { stdout: "ignore", stderr: "pipe" },
      );
      expect(await buildProc.exited).toBe(0);

      const runProc = Bun.spawn([binPath], {
        env: { PATH: "" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const exitCode = await runProc.exited;
      const stdout = await new Response(runProc.stdout).text();
      expect(exitCode).toBe(0);
      expect(JSON.parse(stdout.trim())).toEqual({ ok: 8 });
    } finally {
      if (prevSecret === undefined) {
        delete process.env.NOTCH_TEST_SECRET_DO_NOT_LEAK;
      } else {
        process.env.NOTCH_TEST_SECRET_DO_NOT_LEAK = prevSecret;
      }
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
