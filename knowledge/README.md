# AwesomeSheet function wiki

A plain-Markdown knowledge base that ships inside the app. It does four jobs:

1. **It classifies every Excel function** (516 of them) by Microsoft's category and by the task it is used for: see [taxonomy.md](taxonomy.md).
2. **It answers questions about functions** without the AI model: ask the assistant "how do I use XLOOKUP?", "explain SUMIFS" or "which function removes extra spaces?" and it shows the entry.
3. **It holds your own rules.** Files you add (see below) are shown to the AI model when a request matches them, and a *playbook* (`do:` steps) runs by name.
4. **It can be shown to the AI model as reference** before it writes a formula (the model adapts the pattern to your sheet; the spreadsheet engine still does the calculation). **This is off for the built-in entries**: in our test it did not improve the models' answers and cost about a second per request. Set the environment variable `AWESOMESHEET_KB=all` to turn it on, or `AWESOMESHEET_KB=0` to switch the whole feature off.

## What is in here

| Folder | Content |
|---|---|
| `functions/` | One file per Excel category. Common functions have a full entry (syntax, when to use, phrases people use, examples, pitfalls); the long tail is one table row each. |
| `recipes/` | Task patterns: "total for one condition", "age from a date", "look up to the left"... each names the functions it uses and gives examples. |
| `taxonomy.md` | Generated overview of the classification. |
| `status.json` | Generated: functions the engine cannot calculate (the assistant is told not to use them). |

## The demo sheet used by the examples

Every example in the wiki is run in the real engine before it is added. They all use the same small demo sheet:

| | A | B | C | D | E | F | G | H | I |
|---|---|---|---|---|---|---|---|---|
| 1 | Order ID | Region | Product | Units | Price | Date | Customer | Notes | Cash flow |
| 2 to 13 | 1001 to 1012 | North, South, East, West (repeating) | Pen, Ink, Pad (repeating) | numbers | 1.50, 2.25, 3.00 | real dates | Acme Corp, Beta LLC, ... | some blank | I2:I7 only: -1000, 300, 400, 500, 200, 350 |

A second sheet **Targets** has Region, Manager and Target in A1:C5 (rows 2 to 5: North, South, East, West).

The model sees your own sheet, not this one. The examples show the shape of the answer; it replaces the letters, ranges and criteria with the ones in your data.

## Entry format

```markdown
# Math & trig                         <- one category per file
## Totals and products                <- subcategory (the task)
### SUMIFS                            <- a function name, or a title for a recipe
- syntax: SUMIFS(sum_range, criteria_range1, criteria1, ...)
- use when: one sentence: when this is the right function
- ask: phrases people say, comma separated (this is what the search matches)
- example: =SUMIFS(D2:D13,B2:B13,"North")      (repeat the line for more examples)
- notes: pitfalls, in a sentence or two
- instead: when another function is the better choice
- functions: SUMIFS, SUMIF                     (recipes: the functions they use)
```

One-line entries for the long tail are table rows: `| NAME | syntax | what it does | keywords |`.

Tips for good entries: put the words people actually type in `ask` (not the Excel name); say what the function is NOT for in `notes` or `instead`; keep `notes` short, because the assistant shows only the first lines of an entry to the model.

## Adding your own entries

Put `.md` files in the **knowledge** folder inside AwesomeSheet's data folder (Help > Open my knowledge folder). They use the same format and are read together with the built-in wiki. An entry with the same name as a built-in one replaces it. Use this to teach the assistant how your organisation calculates things; the entries are shown to the model whenever a request matches them, and the answer card says which entry was used:

```markdown
# My company
### Net revenue
- ask: net revenue, revenue after discount, real sales
- use when: you want revenue after discounts
- example: =SUMPRODUCT(D2:D100,E2:E100,1-F2:F100)
- notes: our net revenue is units times price times one minus the discount in column F
```

## Playbooks

An entry with a `do:` line runs when the request contains its name or one of its `ask` phrases as whole words. The steps are plain-English operations the assistant already understands (split, remove duplicates, trim spaces, change capitals, convert text to numbers, delete empty rows, sort, freeze, format, filter...). Nothing runs unless every step is understood, it stops at the first step that fails, and one Undo takes back all of it:

```markdown
### Clean my export
- ask: clean my export, tidy the import
- do: trim spaces; convert text to numbers; delete empty rows
```
