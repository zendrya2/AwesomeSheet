# AwesomeSheet

A free spreadsheet for Windows that works offline, with an optional AI formula assistant that runs on **your own computer**. Your spreadsheets never leave it.

![Text to Columns: a CSV pasted into one column, split with a preview](images/text-to-columns.png)

![Asking the assistant to sort; the card says what it did and offers Undo](images/assistant-operation.png)

- Opens and saves Excel (`.xlsx`, `.xlsm`) and CSV/TSV files, and opens `.ods`.
- Calculates 497 of Excel's 516 functions.
- Ask in plain English, look at the preview, then **Keep** or **Undo**. The AI never calculates numbers itself: it writes a formula and the spreadsheet calculates it.
- **Check my data** lists what is wrong in a sheet (extra spaces, numbers and dates stored as text, spellings that differ, repeated rows) and fixes what you tick. No model needed.
- Text to Columns, Remove Duplicates, Clean up, charts, summary tables, highlighting, work plans, Get data from the web, print and PDF, sheet protection.
- No account, no cloud, no telemetry.

Early release (0.1).

## Download

Get the installer, or the zip that needs no installation, from the [Releases page](https://github.com/zendrya2/AwesomeSheet/releases). `SHA256SUMS.txt` there lists their checksums. Windows 10 or 11, 64-bit.

To remove an installed copy: Windows **Settings > Apps > AwesomeSheet > Uninstall**. Delete `%APPDATA%\AwesomeSheet` to remove settings and downloaded models too.

Until releases are signed, Windows may show "Windows protected your PC". After checking the checksum, choose **More info**, then **Run anyway**.

## The AI assistant (optional)

The spreadsheet works without it. A model is downloaded once from [huggingface.co](https://huggingface.co), checked against a fixed checksum, and runs on the CPU.

| Model | Download | Memory |
|---|---|---|
| Gemma 4 E2B (recommended) | 3.1 GB | about 2.8 GB |
| Qwen2.5-Coder 1.5B (smaller, much less accurate) | 1.1 GB | about 1.8 GB |

## Benchmarks

Formula requests answered correctly:

| Test set | Sonnet (cloud, for reference) | Gemma 4 E2B | Qwen2.5-Coder 1.5B |
|---|---|---|---|
| 37 basic requests | 37 | 32 | 16 |
| 41 harder requests, 3 sheets | 41 | 31 | 14 |
| 45 requests, HR workbook | 45 | 32 | 10 |

The local models ran on an Intel i5-8400 without a graphics card, typically 1 to 2 seconds per answer. Read Sonnet's numbers as a ceiling, not a measurement: the questions were written by a model of the same family, and it answered in a chat, not through the app.

## What does not work yet

Excel pivot tables and tables; running macros; old `.xls` and `.xlsb` files; signing in to private Google Drive or OneDrive files. Saved files have not yet been opened in Microsoft Excel itself. The assistant and the app's own panels are in English only.

## Build from source

You need Node.js 22 on Windows.

```powershell
npm install
npm run dev          # run the app
npm run build        # type-check and build
npm test             # unit tests
npm run dist         # installer and zip in ./release
```

## Code signing policy

<!-- Keep this section: the SignPath Foundation asks for the credit line and a link to the policy. -->
**Not in effect yet:** no release has been signed. The project has applied to the SignPath Foundation; if it is accepted, this applies:

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org). Which files are signed, who approves a release and what the app does on the network are described in [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md).

## Contributing

Bug reports and pull requests are welcome; please read the [code of conduct](CODE_OF_CONDUCT.md) first. `npm run build` and `npm test` must pass, and dependencies must be permissively licensed.

## Licence

[Apache License 2.0](LICENSE). Third-party licences are in `build/THIRD_PARTY_NOTICES.txt`, and under Help > Third-party licenses in the app.
