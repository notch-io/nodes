# if

Conditional router node with `true` and `false` output ports.

```yaml
nodes:
  - name: CheckStatus
    type: if
    params:
      condition: "={{ $json.status === 200 }}"
```

When referencing `fromOutput:` in downstream nodes, quote `"true"` and `"false"` so `Bun.YAML.parse` treats them as strings, not booleans.
