# dateTime

Zero-dependency date and time manipulation node powered by built-in `Date` and `Intl.DateTimeFormat`.

```yaml
nodes:
  - name: FormatTimestamp
    type: dateTime
    params:
      operation: formatDate
      date: "={{ $json.createdAt }}"
      format: custom
      customFormat: YYYY-MM-DD HH:mm:ss
      timezone: America/New_York
      outputFieldName: formattedDate
```
