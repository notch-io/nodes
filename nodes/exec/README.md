# exec

Executes a local command via `ctx.process.run` with tree-kill and exit-code checks.

```yaml
nodes:
  - name: Echo
    type: exec
    params:
      command: echo
      args: ["hello"]
      cwd: "@workflow/scripts"
```

`cwd` is `type: path` and accepts an absolute path, `@workflow/...`, or `@data/...` (not just an absolute directory). `args` defaults to `[]`. When `allowNonZeroExit` is false (default), non-zero exit codes throw an error.
