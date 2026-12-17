# switch

Multi-branch router with dynamic output ports derived from the `cases` parameter plus a `fallback` port.

```yaml
nodes:
  - name: RouteEvent
    type: switch
    params:
      value: "={{ $json.type }}"
      cases: ["created", "updated", "deleted"]
```

For `cases: ["created", "updated", "deleted"]`, the output ports are `created`, `updated`, `deleted`, and `fallback`. Items that match no case go to `fallback`.
