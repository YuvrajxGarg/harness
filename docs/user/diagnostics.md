# Maintenance, power, and diagnostics

Control how aggressively VZN runs background checks, keep your computer awake while agents work, inspect server health, and analyze local trace files.

## Background activity and power

Configure under **Settings → Maintenance** (per environment):

- **Background activity**: Choose **Balanced**, **Performance**, or **Battery saver**—or expand **Advanced** to customize pausing on host lock / low-power / battery, **Git fetch interval**, and provider health check intervals.
- **Keep awake while agents work**: Prevents the host OS from sleeping while an agent turn is running.
- **Continue threads after restarts**: Automatically resumes supported active threads after an update, crash, or reboot ([details](./updating.md#continue-threads-after-restarts)).
- **Provider update checks**: Enables checking for newer provider CLIs and updated model catalogs.
- **Artifacts and logs / Delete now**: Manage disk cleanup ([Storage cleanup](./project-settings.md#storage-cleanup)) and database compaction ([Reclaim database space](./background-service.md#reclaim-database-space)).

## Menu bar and phone controls

On a Mac, click the VZN icon in the menu bar. On a phone, open VZN's home screen. Both show the computer's battery, heat, lid and network, and let you pause or resume agents (one or all), keep the computer awake for a set time (up to 8 hours), and, on a Mac, put it to sleep.

- **Approvals**: The menu bar shows the full request before you can approve it. A request that is too long or incomplete there opens in VZN instead.
- **Keep this Mac awake**: The switch in the menu bar turns all of VZN's keep-awake off. Only the app on that Mac can change it.
- **Sleep now**: Agents pause first, which cuts a step in progress short. Press Resume when you are back. A phone cannot wake the computer.
- Closing the lid still puts the Mac to sleep, and heat and battery rules still win over a set time.

Right-click the menu bar icon for the menu with **Open at login**, **Run in background** and **Quit**.

## Diagnostics view

Open **Settings → Maintenance → Diagnostics** (select an environment) to inspect:

- Live server logs and recent failures
- Trace spans and CPU/memory resource history
- Running child processes (with controls to signal or stop them)
- **OpenTelemetry export** (OTLP HTTP endpoints; see [Export diagnostics](./telemetry.md#export-diagnostics-to-your-own-opentelemetry-receiver))

On mobile, startup crashes from the last 7 days are recorded under **Settings → Diagnostics** for bug reports.

## Inspect local trace files (`vzn trace`)

Summarize latency, rates, interrupts, and failures from the server's rotated trace files directly from the host terminal:

```sh
vzn trace summary                    # Top 25 busiest spans
vzn trace summary --since 30m        # Spans ended in the last 30 minutes
vzn trace summary --since 2h --limit 50
```

Pass `--base-dir <path>` (or set `T3CODE_HOME`) for a non-default data directory.
