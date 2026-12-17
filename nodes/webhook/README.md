# webhook

HTTP webhook trigger node supporting `none`, `header`, `bearer`, and `hmac` verification.

```yaml
nodes:
  - name: Hook
    type: webhook
    params:
      path: /hooks/events
      authType: bearer
      secret: "={{ $secrets.webhook.token }}"
```

Reference secrets with `={{ $secrets... }}` rather than hardcoding them in plaintext.
