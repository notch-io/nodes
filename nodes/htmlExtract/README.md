# htmlExtract

Extracts text or attribute values from HTML using `HTMLRewriter`.

```yaml
nodes:
  - name: ParseLinks
    type: htmlExtract
    params:
      html: "={{ $json.body }}"
      selector: a.storylink
      attribute: href
```
