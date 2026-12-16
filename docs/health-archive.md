# Checkup archive

The signed-in page `/health/daily` keeps the Apple Health daily report and, when configured, adds a checkup archive: a year-by-year table, imaging findings, each year's abnormal list, and health suggestions. Login is unchanged. The archive is not part of `GET /api/health/daily` and the server does not serve the file as a static asset.

Personal values stay out of the git checkout. The process reads them from a JSON file at runtime.

## Where to point the server

Set `HEALTH_ARCHIVE_PATH` on the same process that serves the dashboard (`npm run dashboard:live`, which runs `scripts/serve-live-dashboard.mjs`). For a systemd unit, that is an `Environment=` line. For a shell, export it before starting the process.

```bash
HEALTH_ARCHIVE_PATH=/var/lib/binance/health-archive.json
```

Use an absolute path outside this repository. A file inside the checkout, including under `state/` or `artifacts/`, is not loaded. Create the file as the user that runs the dashboard and set its mode to `0600`:

```bash
install -m 600 /dev/null /var/lib/binance/health-archive.json
```

Then replace that empty file with the JSON below. Do not commit the file. The name `health-archive.json` is gitignored anywhere in the checkout as a backstop; the live path should still be outside the checkout, because a file inside the checkout is ignored by the loader even if it is not gitignored.

If `HEALTH_ARCHIVE_PATH` is unset, `/health/daily` is only the daily report and the archive section is omitted. If the variable is set but the file is missing, unreadable, not mode `0600`, not valid JSON, or fails the shape below, the daily report still renders and the archive section says `体检档案未加载`. The server does not substitute any archive built into the code.

## File shape

UTF-8 JSON object, at most 512 KiB. Unknown fields are rejected. Measurements should be strings so the report's own spelling is preserved. Columns follow `checkups` by `date`, earliest first.

| Field | Required | Meaning |
| --- | --- | --- |
| `source` | no | Short provider label. Shown as `<source> · N 次`. |
| `summary` | no | Lead paragraph above the tables. |
| `referenceNotes` | no | Strings listed under 各年参考范围. |
| `metrics` | no | Rows of the number table. Each item is `{ "key", "label", "unit" }`. `key` is `[A-Za-z][A-Za-z0-9_]*`. |
| `imaging` | no | Rows of the imaging table, same shape as `metrics`. |
| `checkups` | yes | One object per report, at least one. |
| `disclaimer` | no | Paragraph above the suggestions. Put medication instructions here. |
| `suggestions` | no | `{ "id", "title", "text" }`. `id` uses the same key alphabet. |

Each checkup:

| Field | Required | Meaning |
| --- | --- | --- |
| `year` | yes | Integer, 1900–2100. |
| `date` | yes | `YYYY-MM-DD` in that `year`. |
| `examNo` | no | Exam number. |
| `place` | no | Site name. |
| `heightCm` | no | Height as recorded on that report. |
| `metrics` | no | Map of metric `key` to a cell. Keys must match `metrics`. |
| `imaging` | no | Map of imaging `key` to a cell. Keys must match `imaging`. |
| `findings` | no | Strings, that year's abnormal list. |

Each cell is `{ "value", "status", "note" }`. `status` is:

- `plain` (default): ordinary value
- `high`: drawn red. Use this when that report listed the item as abnormal or above its own reference range.
- `watch`: drawn orange. Use this for high-normal blood pressure (`血压正常高值`).
- `missing`: the cell shows `未查`

Omitting a key for a year also shows `未查`. `note` is a short second line, such as the report's own flag.

## Example

Placeholders only. Replace every angle-bracket value before use. Do not commit the filled file.

```json
{
  "source": "<provider>",
  "summary": "<lead paragraph>",
  "referenceNotes": ["<reference note for one year>"],
  "metrics": [
    { "key": "bp", "label": "<blood pressure label>", "unit": "mmHg" },
    { "key": "alt", "label": "<lab label>", "unit": "U/L" }
  ],
  "imaging": [
    { "key": "liver", "label": "<imaging label>" }
  ],
  "checkups": [
    {
      "year": 2001,
      "date": "2001-01-01",
      "examNo": "<exam number>",
      "place": "<site>",
      "heightCm": "<cm>",
      "metrics": {
        "bp": { "value": "<reading>", "status": "watch", "note": "<flag>" },
        "alt": { "value": "<result>", "status": "high" }
      },
      "imaging": {
        "liver": { "value": "<imaging text>", "status": "plain" }
      },
      "findings": ["<abnormal item>"]
    },
    {
      "year": 2002,
      "date": "2002-01-01",
      "examNo": "<exam number>",
      "place": "<site>",
      "heightCm": "<cm>",
      "metrics": {
        "bp": { "value": "<reading>", "status": "plain" }
      },
      "imaging": {
        "liver": { "status": "missing" }
      },
      "findings": []
    }
  ],
  "disclaimer": "<not a diagnosis; medication instruction goes here>",
  "suggestions": [
    { "id": "example", "title": "<title>", "text": "<suggestion>" }
  ]
}
```

On a narrow screen each metric becomes a block of year-by-year values so the numbers are not clipped. Wide screens keep one table with a column per checkup.
