# schedule

Recurring cron or interval trigger node.

```yaml
nodes:
  # Run every day at 09:00 local time
  - name: DailyMorning
    type: schedule
    params:
      cron: "0 9 * * *"
      timezone: America/New_York

  # Or run on a fixed millisecond interval (>= 1000 ms)
  - name: Every5Minutes
    type: schedule
    params:
      intervalMs: 300000
      emitOnStart: true
```

`timezone` is an IANA timezone name for cron evaluation. `intervalMs` must be >= 1000.
