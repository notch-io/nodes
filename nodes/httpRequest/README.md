# httpRequest

Performs size-limited HTTP requests with retryable error classification and BinaryRef support via `ctx.http.fetch`.

```yaml
nodes:
  - name: FetchUser
    type: httpRequest
    params:
      url: "={{ 'https://api.example.com/users/' + $json.id }}"
      method: GET
```

Binary responses are handled through opaque `BinaryRef` references (`ctx.binary.create` / `ctx.binary.read`), not inline `IBinaryJson`. Set `retryNonIdempotent: true` to allow retrying 429/5xx responses for POST/PATCH requests.
