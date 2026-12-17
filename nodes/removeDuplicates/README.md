# removeDuplicates

Deduplicates items within the current batch or across executions using engine-owned `ctx.state` (no `stateFile`).

```yaml
nodes:
  - name: DedupeNews
    type: removeDuplicates
    params:
      operation: previousExecutions
      compareField: link
      historySize: 10000
```

Outputs are emitted on the `kept` and `discarded` ports. Use `operation: clearHistory` to reset the stored seen-keys.
