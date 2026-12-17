# aggregate

Collects all incoming items into a single JSON array field.

```yaml
nodes:
  - name: CollectResults
    type: aggregate
    params:
      destinationFieldName: results
```
