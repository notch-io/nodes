# xml

Converts between XML strings and JSON objects (`xmlToJson` and `jsonToXml`).

```yaml
nodes:
  - name: ParseXml
    type: xml
    params:
      mode: xmlToJson
      data: "={{ $json.body }}"
      destinationKey: parsed
```
