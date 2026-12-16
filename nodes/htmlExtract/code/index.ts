import type { Node } from "../../../notch-node.d.ts";

const htmlExtractNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, idx) => {
      const html = await ctx.param<string>("html", idx);
      const selector = await ctx.param<string>("selector", idx);
      const attribute = await ctx.param<string | undefined>("attribute", idx);

      const matches: string[] = [];
      let currentText = "";
      let collecting = false;

      const rewriter = new HTMLRewriter().on(selector, {
        element(el) {
          if (attribute) {
            const attrVal = el.getAttribute(attribute);
            if (attrVal !== null) matches.push(attrVal);
          } else {
            currentText = "";
            collecting = true;
            el.onEndTag(() => {
              collecting = false;
              matches.push(currentText.trim());
            });
          }
        },
        text(t) {
          if (collecting) currentText += t.text;
        },
      });

      await rewriter.transform(new Response(html)).text();
      return { json: { ...item.json, extracted: matches } };
    });
  },
};

export default htmlExtractNode;
