# Hours

Offline-first time tracking for accounting clients, including nonprofit and tithing offsets. Hours is a static progressive web app: the files at the repository root are the site. There is no build step and no external runtime dependency.

Publish it with GitHub Pages from the `main` branch, root directory. A project site is served at `/<repository>/` (this repository is named `hours`, so the path is `/hours/`). Relative `./` paths keep the same files working on any static host, including Pocket-Kit-Apps.

## What you can do

- Add, edit, and archive clients. Each client is **Billable** or **Nonprofit / Tithe**, with a default hourly rate and optional notes.
- Start a timer for a client. The start time is stored locally, so closing the browser or going offline does not drop it. Stop rounds to the nearest 1, 5, 6, or 15 minutes (default: exact / 1 minute). A stop shorter than half of that increment still keeps the real elapsed time.
- Log time manually with a date, hours or a start/end clock range, a task, and an optional rate override.
- Mark billable entries **Unbilled** or **Billed**, and nonprofit entries **Uncredited** or **Credited**.
- Set a monthly or annual donation goal. For the period you pick (this month, last month, quarter, year to date, or a custom range), Hours shows nonprofit hours, credited time value (hours × the rate saved on each entry), cash donations, what remains of the goal, and any surplus.
- Filter a timesheet and download CSV, or export and import a full JSON backup.

All of that stays in an IndexedDB database named `hours` on the device. Nothing is uploaded.

## Goal math

A monthly goal is scaled across the calendar months in the selected period. A partial month counts as `goal × days in the overlap ÷ days in that month`.

An annual goal is scaled the same way across calendar years: `goal × days in the overlap ÷ days in that year`.

Remaining after time alone is `max(0, period goal − credited time value)`. Surplus from time alone is the amount above the goal. Cash donations reduce what is left, and can add to the surplus:

- Remaining = `max(0, period goal − time credited − cash donated)`
- Surplus = `max(0, time credited + cash donated − period goal)`

Every nonprofit entry in the period counts toward the time value. Marking one Credited is a bookkeeping flag, like marking a billable entry Billed.

## Develop

```bash
node --test
```

Serve the repository under `/hours/` (GitHub Pages project-site path):

```bash
mkdir -p /tmp/hours-root
ln -sfn "$PWD" /tmp/hours-root/hours
python3 -m http.server 8765 --bind 127.0.0.1 --directory /tmp/hours-root
```

Open `http://127.0.0.1:8765/hours/`.

Regenerate the PNG icons with `python3 scripts/make-icons.py`.
