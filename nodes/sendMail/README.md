# sendMail

Sends emails over SMTP with plain text, HTML, or both formats, plus file and inline (`cid:`) attachments from `BinaryRef` items.

```yaml
nodes:
  - name: NotifyUser
    type: sendMail
    params:
      host: smtp.gmail.com
      port: 465
      secure: true
      user: "={{ $env.SMTP_USER }}"
      password: "={{ $env.SMTP_PASS }}"
      from: "Notch Alerts <alerts@example.com>"
      to: "={{ $json.email }}"
      subject: "={{ 'Report ready: ' + $json.title }}"
      format: both
      text: "Your report is attached."
      html: '<p>Your report is attached. <img src="cid:logo"></p>'
      attachments:
        - report
      inlineAttachments:
        - logo
```

Use `port: 587` with `secure: false` for automatic `STARTTLS` upgrades, and set `requireTls: true` if you want to fail whenever a server does not support encryption.
