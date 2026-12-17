# executeWorkflow

Compiles and runs another local workflow YAML file with recursion protection.

```yaml
nodes:
  - name: RunSubflow
    type: executeWorkflow
    params:
      workflowPath: "@workflow/flows/subflow.yaml"
      mode: once
```

`workflowPath` is `type: path` and accepts an absolute path, `@workflow/...`, or `@data/...` (not just an absolute path). `mode` is `once` (run once with all items) or `eachItem` (run once per incoming item), defaulting to `once`.
