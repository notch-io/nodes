# filter

Filters incoming items into `kept` and `discarded` output ports.

```yaml
nodes:
  - name: OnlyPassed
    type: filter
    params:
      condition: "={{ $json.score >= 50 }}"
```
