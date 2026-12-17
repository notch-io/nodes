# merge

Merges items from dynamic input ports via `append` or `combineByPosition`.

```yaml
nodes:
  - name: Combine
    type: merge
    params:
      inputNames:
        - in0
        - in1
      mode: append
```

`inputNames` defaults to `["in0", "in1"]`. In `combineByPosition` mode, items at the same index across inputs are merged field-by-field.
