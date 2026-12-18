# markdown

Converts between Markdown and HTML (`markdownToHtml` and `htmlToMarkdown`).

```yaml
nodes:
  - name: RenderHtml
    type: markdown
    params:
      mode: markdownToHtml
      data: "={{ $json.body }}"
      destinationKey: html
```
