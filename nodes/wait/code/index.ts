import type { Node } from "../../../notch-node.d.ts";

const waitNode: Node = {
  async run(ctx) {
    const items = ctx.input();
    const durationMs = Math.max(0, await ctx.param<number>("durationMs"));
    if (durationMs > 0) {
      await new Promise<void>((resolve, reject) => {
        if (ctx.signal.aborted) {
          reject(new Error("Wait aborted"));
          return;
        }
        const timer = setTimeout(() => {
          ctx.signal.removeEventListener("abort", onAbort);
          resolve();
        }, durationMs);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error("Wait aborted"));
        };
        ctx.signal.addEventListener("abort", onAbort, { once: true });
      });
    }
    return [...items];
  },
};

export default waitNode;
