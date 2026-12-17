# stopAndError

Explicitly halts the current branch with a structured `NodeError` so the workflow's `errorWorkflow` handles it.

```yaml
nodes:
  - name: FailInvalid
    type: stopAndError
    params:
      errorMessage: "Missing required customer ID"
      errorCode: INVALID_INPUT
```

The node throws an `Error` with `err.name = "NodeError"` and the optional `errorCode`. Logs are written as structured JSONL lines (not `.log` alerts); `onWorkflowError` is not a v1 workflow key—use `errorWorkflow` instead.
