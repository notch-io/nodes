# code

Executes user JavaScript inside an isolated subprocess via `ctx.runJavaScript`.

```yaml
nodes:
  - name: Transform
    type: code
    params:
      jsCode: "return items.map(i => ({ json: { doubled: i.json.n * 2 } }));"
```

`jsCode` receives `input` (the array of items) and must return an array of items or JSON objects. The node injects `const items = input;` so you can reference `items` directly in your snippet.
