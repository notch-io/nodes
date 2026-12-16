/**
 * `set` action node — assigns or reshapes JSON properties per item.
 */

const setNode = {
  async execute() {
    const items = this.getInputData(0);
    const keepOnlySet = this.getNodeParameter("keepOnlySet", 0, false);

    const output = items.map((item, idx) => {
      const evaluated = this.getNodeParameter("values", idx, {});
      return {
        json: keepOnlySet ? evaluated : { ...item.json, ...evaluated },
        pairedItem: { item: idx },
      };
    });

    return [output];
  },
};

export default setNode;
