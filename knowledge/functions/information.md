# Information

Tests that tell you what is in a cell (number, text, empty, error), and facts about the sheet. They return TRUE or FALSE and are mostly used inside IF.

## Test a cell

### ISNUMBER
- syntax: ISNUMBER(value)
- use when: you want to know whether a cell holds a number (dates count as numbers)
- ask: is it a number, check if numeric, contains a number, is numeric, number or text
- example: =ISNUMBER(D2)
- example: =ISNUMBER(SEARCH("corp",G2))
- notes: the second form is the usual "contains" test: SEARCH returns a number when the text is found

### ISTEXT
- syntax: ISTEXT(value)
- use when: you want to know whether a cell holds text
- ask: is it text, check if text, contains words, is a string
- example: =ISTEXT(C2)

### ISBLANK
- syntax: ISBLANK(value)
- use when: you want to know whether a cell is completely empty
- ask: is it empty, is blank, missing, no entry, not filled in, check for empty cells, cell is blank, blank
- example: =ISBLANK(H2)
- example: =IF(ISBLANK(H2),"missing",H2)
- notes: a cell with a space or an empty text "" is not blank; test those with LEN(TRIM(x))=0

### ISERROR
- syntax: ISERROR(value)
- use when: you want to know whether a formula returned any error
- ask: is it an error, has an error, check for errors, did the formula fail
- example: =ISERROR(D2/E2)
- instead: IFERROR to replace the error directly

### ISNA
- syntax: ISNA(value)
- use when: you want to know whether a lookup found nothing (#N/A)
- ask: is not available, lookup failed, no match found, is #N/A
- example: =ISNA(MATCH(1005,A2:A13,0))

### ISEVEN
- syntax: ISEVEN(number)
- use when: you want to know whether a whole number is even
- ask: is it even, even number, every second row, alternate rows
- example: =ISEVEN(A2)

### ISODD
- syntax: ISODD(number)
- use when: you want to know whether a whole number is odd
- ask: is it odd, odd number, every other row
- example: =ISODD(A2)

| ISERR | ISERR(value) | TRUE for any error except #N/A | is error except not available |
| ISNONTEXT | ISNONTEXT(value) | TRUE when the value is not text | is not text |
| ISLOGICAL | ISLOGICAL(value) | TRUE when the value is TRUE or FALSE | is true or false value |
| ISREF | ISREF(value) | TRUE when the value is a cell reference | is a reference |
| ISFORMULA | ISFORMULA(reference) | TRUE when the cell holds a formula | has a formula, is a formula |
| ISOMITTED | ISOMITTED(argument) | TRUE when a LAMBDA argument was left out | lambda argument missing |

## Type and errors

### N
- syntax: N(value)
- use when: you want a value as a number (text becomes 0, TRUE becomes 1)
- ask: convert to number, text as zero, boolean to number
- example: =N(D2)

### NA
- syntax: NA()
- use when: you want to return the #N/A error on purpose, for example to leave a point out of a chart
- ask: return not available, gap in a chart, mark as missing
- example: =IF(D2=0,NA(),D2)

| TYPE | TYPE(value) | a code for the kind of value: 1 number, 2 text, 4 logical, 16 error, 64 array | what type is this |
| ERROR.TYPE | ERROR.TYPE(error_val) | a number for each kind of error value | which error is it |

## Workbook and environment

| CELL | CELL(info_type, [reference]) | information about a cell such as its address, row, column, format or file name | cell address, file name, cell format |
| INFO | INFO(type_text) | information about the operating environment (limited here) | system information |
| SHEET | SHEET([value]) | the number of a sheet in the workbook | sheet number |
| SHEETS | SHEETS([reference]) | how many sheets a reference or the workbook has | number of sheets |
