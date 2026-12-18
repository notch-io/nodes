# emailReadImap

Polls an IMAP mailbox (`kind: trigger`) and emits parsed emails in both `manual` (`notch run`) and `daemon` (`notch serve`) modes.

```yaml
nodes:
  - name: OnEmail
    type: emailReadImap
    params:
      host: imap.gmail.com
      port: 993
      secure: true
      user: "={{ $env.IMAP_USER }}"
      password: "={{ $secrets.imap.password }}"
      mailbox: INBOX
      pollIntervalMs: 60000
      postProcessAction: read
```
