# Lookup & reference

Finding a value in a table, working with positions and references, and the dynamic-array functions that filter, sort and reshape ranges. Demo sheet: see [../README.md](../README.md); the second sheet is Targets (A=Region, B=Manager, C=Target, rows 2 to 5).

## Look up a value

### VLOOKUP
- syntax: VLOOKUP(lookup_value, table_array, col_index_num, [range_lookup])
- use when: you have an id, name or code and want the matching value from another column of a table; also "what is X for Y" questions about one specific row
- ask: look up, match the id, details of, who is the, what is the value for, who is responsible for, find the matching row, the value belonging to
- example: =VLOOKUP("North",Targets!A2:C5,3,FALSE)
- example: =VLOOKUP(1005,A2:H13,4,FALSE)
- example: =IFERROR(VLOOKUP(B2,Targets!A2:C5,2,FALSE),"Not found")
- notes: always end with FALSE for an exact match; the value you search for must be in the FIRST column of table_array; col_index_num counts from that first column; it cannot look to the left
- instead: INDEX with MATCH (any direction) or XLOOKUP (simpler); COUNTIF/SUMIFS only for counting or totalling many rows

### HLOOKUP
- syntax: HLOOKUP(lookup_value, table_array, row_index_num, [range_lookup])
- use when: your table runs across (headers in the first row) and you want a value from a lower row
- ask: horizontal lookup, look across, find in the header row and return the row below
- example: =HLOOKUP("Units",A1:H13,3,FALSE)
- notes: like VLOOKUP but for rows; end with FALSE for an exact match

### XLOOKUP
- syntax: XLOOKUP(lookup_value, lookup_array, return_array, [if_not_found], [match_mode], [search_mode])
- use when: you want to find a value in one column or row and return the matching value from another, in any direction
- ask: look up, match, what is the, lookup to the left, return the value for the id, find the last match, who is the, what is the value for, who is responsible for, find the matching row, the value belonging to
- example: =XLOOKUP(1005,A2:A13,D2:D13)
- example: =XLOOKUP("North",Targets!A2:A5,Targets!C2:C5,"Not found")
- example: =XLOOKUP(1,(B2:B13="North")*(C2:C13="Pen"),D2:D13,"none")
- notes: exact match by default; the last example looks up on two conditions; search_mode -1 finds the last match
- instead: INDEX with MATCH in older Excel

### LOOKUP
- syntax: LOOKUP(lookup_value, lookup_vector, [result_vector])
- use when: you want an approximate lookup in a sorted list, for example the last value in a column
- ask: last value in a column, approximate match lookup, find the grade band, closest smaller
- example: =LOOKUP(2,1/(D2:D13<>""),D2:D13)
- example: =LOOKUP(D2,{0,50,100,150},{"D","C","B","A"})
- notes: the first example returns the last non-empty value; the second maps a number to a band (the list must be sorted)

### INDEX
- syntax: INDEX(array, row_num, [column_num])
- use when: you want the value at a position in a range, usually together with MATCH to look something up
- ask: value at position, get the nth item, return the cell at, look up to the left, name of the row with the highest value, who has the largest
- example: =INDEX(D2:D13,MATCH(1005,A2:A13,0))
- example: =INDEX(C2:C13,MATCH(MAX(D2:D13),D2:D13,0))
- example: =INDEX(A2:H13,3,4)
- notes: INDEX(return_range, MATCH(value, search_range, 0)) works in any direction; the second example returns the product of the row with the most units

### MATCH
- syntax: MATCH(lookup_value, lookup_array, [match_type])
- use when: you want the position of a value in a list (use 0 for an exact match)
- ask: position of, which row is, where is the value, row number of the match, index of the item
- example: =MATCH(1005,A2:A13,0)
- example: =MATCH(MAX(D2:D13),D2:D13,0)
- notes: end with 0 for an exact match; 1 (default) needs a sorted list; result is the position inside the range, not the sheet row

### XMATCH
- syntax: XMATCH(lookup_value, lookup_array, [match_mode], [search_mode])
- use when: you want the position of a value in a list with more options than MATCH (last match, wildcards)
- ask: position of the last match, find position searching from the bottom
- example: =XMATCH(1005,A2:A13)
- notes: exact match by default

## Cells, rows and positions

### ROW
- syntax: ROW([reference])
- use when: you want the row number of a cell, or a running index in the sheet
- ask: row number, which row, current row, number the rows
- example: =ROW(A5)
- example: =ROW()-1

### COLUMN
- syntax: COLUMN([reference])
- use when: you want the column number of a cell
- ask: column number, which column, column index
- example: =COLUMN(C1)

### ROWS
- syntax: ROWS(array)
- use when: you want to know how many rows a range has
- ask: how many rows, number of rows in the range, row count
- example: =ROWS(D2:D13)

### COLUMNS
- syntax: COLUMNS(array)
- use when: you want to know how many columns a range has
- ask: how many columns, number of columns, column count
- example: =COLUMNS(A1:H1)

### OFFSET
- syntax: OFFSET(reference, rows, cols, [height], [width])
- use when: you want a cell or range a given number of rows and columns away from a starting cell, or a range that moves
- ask: cell below, move down and right, last 3 rows, moving window, dynamic range, rolling total
- example: =OFFSET(D2,3,0)
- example: =SUM(OFFSET(D2,0,0,3,1))
- notes: recalculates on every change; INDEX is usually a better choice

### INDIRECT
- syntax: INDIRECT(ref_text, [a1])
- use when: you want to build a reference from text, such as a sheet name or column held in a cell
- ask: reference from text, sheet name in a cell, build a cell address, dynamic sheet reference, use the text as a range
- example: =INDIRECT("D"&2)
- example: =SUM(INDIRECT("Targets!C2:C5"))
- notes: recalculates on every change; breaks if sheets are renamed

### CHOOSE
- syntax: CHOOSE(index_num, value1, [value2], ...)
- use when: you want to pick one of a few listed values by number (day names, band labels)
- ask: pick the nth value, number to name, choose between options, day name from number
- example: =CHOOSE(WEEKDAY(F2,2),"Mon","Tue","Wed","Thu","Fri","Sat","Sun")
- example: =CHOOSE(2,"low","medium","high")

| ADDRESS | ADDRESS(row_num, column_num, [abs_num], [a1], [sheet_text]) | the cell address as text, for example $C$5 | cell address as text |
| AREAS | AREAS(reference) | how many separate areas a reference contains | number of areas |
| HYPERLINK | HYPERLINK(link_location, [friendly_name]) | a clickable link | make a link, clickable url |
| FORMULATEXT | FORMULATEXT(reference) | the formula in a cell shown as text | show the formula, formula as text |

## Filter, sort and reshape ranges

### FILTER
- syntax: FILTER(array, include, [if_empty])
- use when: you want the rows of a table that meet a condition, as a list that fills several cells
- ask: show only the rows where, extract rows, filter by, all rows that match, list matching, list all, show all the rows, every row where, all the rows for
- example: =FILTER(A2:D13,B2:B13="North")
- example: =FILTER(C2:C13,(B2:B13="North")*(D2:D13>100),"none")
- notes: spills into the cells below and to the right; multiply conditions for AND, add them for OR

### SORT
- syntax: SORT(array, [sort_index], [sort_order], [by_col])
- use when: you want a sorted copy of a range (1 = ascending, -1 = descending)
- ask: sort, sorted list, rank the rows, top to bottom
- example: =SORT(A2:D13,4,-1)
- example: =SORT(C2:C13)
- notes: sort_index is the column inside the range; the result spills

### SORTBY
- syntax: SORTBY(array, by_array1, [sort_order1], [by_array2, sort_order2], ...)
- use when: you want to sort a range by another range or by several columns
- ask: sort by another column, sort by two columns, order one list by another, sort by a column then by another
- example: =SORTBY(C2:C13,D2:D13,-1)
- example: =SORTBY(A2:D13,B2:B13,1,D2:D13,-1)

### UNIQUE
- syntax: UNIQUE(array, [by_col], [exactly_once])
- use when: you want the distinct values of a column (a list without repeats)
- ask: unique values, distinct list, remove duplicates in a list
- example: =UNIQUE(B2:B13)
- example: =COUNTA(UNIQUE(G2:G13))
- notes: the last form counts distinct values; exactly_once TRUE keeps only values that appear once

### TAKE
- syntax: TAKE(array, rows, [columns])
- use when: you want the first or last rows or columns of a range
- ask: first 3 rows, last 5 rows, top 3, the top five after sorting, take the first n
- example: =TAKE(SORT(A2:D13,4,-1),3)
- example: =TAKE(D2:D13,-3)
- notes: negative numbers count from the end

### DROP
- syntax: DROP(array, rows, [columns])
- use when: you want a range without its first or last rows or columns
- ask: remove the first row, skip the header, drop the last rows
- example: =DROP(A1:H13,1)

### TRANSPOSE
- syntax: TRANSPOSE(array)
- use when: you want rows turned into columns or columns into rows
- ask: transpose, flip rows and columns, rotate a table, swap rows and columns
- example: =TRANSPOSE(B2:B5)

### TOCOL
- syntax: TOCOL(array, [ignore], [scan_by_column])
- use when: you want a block of cells turned into one column
- ask: stack into one column, flatten, make a single list from a table
- example: =TOCOL(A2:B5)

### HSTACK
- syntax: HSTACK(array1, [array2], ...)
- use when: you want ranges placed side by side as one block
- ask: combine columns side by side, append columns, put ranges next to each other
- example: =HSTACK(A2:A13,D2:D13)

### VSTACK
- syntax: VSTACK(array1, [array2], ...)
- use when: you want ranges stacked on top of each other as one block
- ask: combine lists, append ranges, stack tables, put one range below another
- example: =VSTACK(B2:B5,B6:B9)

| CHOOSECOLS | CHOOSECOLS(array, col_num1, [col_num2], ...) | pick columns of a range by number | select columns, pick columns |
| CHOOSEROWS | CHOOSEROWS(array, row_num1, [row_num2], ...) | pick rows of a range by number | select rows, pick rows |
| EXPAND | EXPAND(array, rows, [columns], [pad_with]) | enlarge a range to a size, padding the new cells | pad a range |
| TOROW | TOROW(array, [ignore], [scan_by_column]) | a block of cells turned into one row | flatten to a row |
| WRAPCOLS | WRAPCOLS(vector, wrap_count, [pad_with]) | a list wrapped into columns of a given height | wrap into columns |
| WRAPROWS | WRAPROWS(vector, wrap_count, [pad_with]) | a list wrapped into rows of a given width | wrap into rows |
| TRIMRANGE | TRIMRANGE(range, [trim_rows], [trim_cols]) | remove empty rows and columns at the edges of a range (NOT available here) | trim blank cells |

## Summarize by group

| GROUPBY | GROUPBY(row_fields, values, function, ...) | summarise values by a field, like a small pivot table | group and total, summary by category |
| PIVOTBY | PIVOTBY(row_fields, col_fields, values, function, ...) | summarise values by two fields, like a pivot table (NOT available here: use SUMIFS with UNIQUE) | pivot table formula |
| PERCENTOF | PERCENTOF(subset, total) | a subset as a share of a total | share of total |
| GETPIVOTDATA | GETPIVOTDATA(data_field, pivot_table, ...) | value from a pivot table (NOT available here) | read a pivot table |

## External and rich data

| RTD | RTD(prog_id, server, topic1, ...) | real-time data from a COM server (NOT available here) | live data feed |
| IMAGE | IMAGE(source, [alt_text], [sizing], [height], [width]) | show a picture from a web address in a cell (NOT available here) | picture in a cell |
