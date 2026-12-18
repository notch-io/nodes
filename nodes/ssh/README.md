# ssh

Executes remote shell commands and transfers files over SFTP (`BinaryRef`) using password or private-key authentication.

## Remote Command (`exec`)

```yaml
nodes:
  - name: CheckDisk
    type: ssh
    params:
      host: "={{ $env.SSH_HOST }}"
      port: 22
      username: "={{ $env.SSH_USER }}"
      authentication: privateKey
      privateKey: "={{ $env.SSH_PRIVATE_KEY }}"
      operation: exec
      cwd: /var/www/app
      command: df -h
```

## SFTP Upload / Download

```yaml
nodes:
  - name: DownloadLog
    type: ssh
    params:
      host: "={{ $env.SSH_HOST }}"
      username: "={{ $env.SSH_USER }}"
      authentication: password
      password: "={{ $env.SSH_PASSWORD }}"
      operation: download
      remotePath: /var/log/app.log
      binaryProperty: data
```
