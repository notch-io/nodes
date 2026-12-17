# files

Reads and writes local files atomically as JSON, text, or BinaryRef via `ctx.binary`.

```yaml
nodes:
  - name: SaveReport
    type: files
    params:
      operation: write
      filePath: "@data/reports/notch-report.json"
      data: "={{ $json }}"
```

`filePath` is `type: path` and accepts an absolute path, `@workflow/...`, or `@data/...` (not just absolute). Binary payloads are handled through opaque `BinaryRef` references (`ctx.binary.create` / `ctx.binary.read`), not inline `IBinaryJson`.
