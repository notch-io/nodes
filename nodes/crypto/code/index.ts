import type { Node } from "../../../notch-node.d.ts";

const cryptoNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, idx) => {
      const action = (await ctx.param<string>("action", idx)) ?? "hash";
      const algorithm =
        ((await ctx.param<string>("algorithm", idx)) as "sha256" | "sha512") ??
        "sha256";
      const encoding =
        ((await ctx.param<string>("encoding", idx)) as "hex" | "base64") ??
        "hex";
      const destField =
        (await ctx.param<string>("destinationField", idx)) ?? "hash";

      let outputVal: string;
      if (action === "uuid") {
        outputVal = crypto.randomUUID();
      } else {
        const value = (await ctx.param<string | undefined>("value", idx)) ?? "";
        if (action === "hmac") {
          const secret =
            (await ctx.param<string | undefined>("secret", idx)) ?? "";
          if (!secret) {
            throw new Error('crypto: "secret" is required for hmac action');
          }
          const hasher = new Bun.CryptoHasher(algorithm, secret);
          hasher.update(value);
          outputVal = hasher.digest(encoding);
        } else {
          const hasher = new Bun.CryptoHasher(algorithm);
          hasher.update(value);
          outputVal = hasher.digest(encoding);
        }
      }

      return {
        json: { ...item.json, [destField]: outputVal },
      };
    });
  },
};

export default cryptoNode;
