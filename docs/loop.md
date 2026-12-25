# Repeating a task: `/loop`

```text
/loop 10m check whether the build passed, and fix it if it failed
/loop stop
```

`/loop [interval] <task>` runs the task now and then again at each interval, in the same session.

- **Turn it on first:** add `"experimental": { "schedules": true }` to `~/.config/kete/kete.json` or the
  project's `.kete/kete.json`. It uses OpenCode's scheduled tasks, which are still experimental.
- **Interval:** `5m`, `2h`, `90 min` or `every 1 hour`; 10 minutes if you leave it out. The shortest is 1 minute.
- **It ends by itself after 24 hours.** `/loop stop` ends every loop in this session sooner; it prints
  nothing, and a run that is already queued still happens.
- A repeat is skipped while the previous repeat is still waiting to start.
- Runs happen only while a Kete server is running on this computer. Each one is a full turn, billed like
  one you type, with the same permissions: if a tool needs your approval, it waits for you.
- Repeated runs send the task's text only, not files you attached. A `/command` can't be repeated.

For a time of day, a longer interval or a condition, use `/schedule`, which hands your request to the model.
