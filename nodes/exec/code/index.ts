import type { Node } from "../../../notch-node.d.ts";

const execNode: Node = {
  async run(ctx) {
    return ctx.each(async (_item, idx) => {
      const command = await ctx.param<string>("command", idx);
      const args = (await ctx.param<string[]>("args", idx)) ?? [];
      const cwd = await ctx.param<string | undefined>("cwd", idx);
      const allowNonZeroExit =
        (await ctx.param<boolean>("allowNonZeroExit", idx)) ?? false;

      const res = await ctx.process.run([command, ...args], {
        ...(cwd ? { cwd } : {}),
      });
      const stdout = new TextDecoder().decode(res.stdout);
      const stderr = new TextDecoder().decode(res.stderr);

      if (res.exitCode !== 0 && !allowNonZeroExit) {
        throw new Error(
          `exec "${command}" exited with code ${res.exitCode}${stderr.trim() ? `: ${stderr.trim()}` : ""}`,
        );
      }

      return {
        json: {
          exitCode: res.exitCode,
          stdout,
          stderr,
        },
      };
    });
  },
};

export default execNode;
