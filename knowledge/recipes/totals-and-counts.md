# Recipes: totals, counts and averages

Everyday patterns for adding up, counting and averaging. Adapt the column letters and the criteria to the sheet in front of you. Demo sheet: see [../README.md](../README.md).

## Totals

### Total of a column
- ask: total, sum, add up, grand total, how much in total
- functions: SUM
- use when: you want the sum of every number in one column
- example: =SUM(D2:D13)
- notes: use the real data rows, for example D2:D13, not the whole column

### Total for one condition
- ask: sum where, add up only the, total of column D where column B is, total for a given value, total where another column equals, sum for one group
- functions: SUMIFS, SUMIF
- use when: you want the total of a column for the rows where another column equals a value or meets one test
- example: =SUMIFS(D2:D13,B2:B13,"North")
- example: =SUMIFS(D2:D13,D2:D13,">100")
- notes: the range to add comes first in SUMIFS; put text and operators in quotes

### Total for several conditions
- ask: sum where both, total with two conditions, total between two dates
- functions: SUMIFS
- use when: you want the total of a column for rows that meet two or more conditions at the same time
- example: =SUMIFS(D2:D13,B2:B13,"North",C2:C13,"Pen")
- example: =SUMIFS(D2:D13,B2:B13,"North",F2:F13,">="&DATE(2025,2,1))
- notes: every condition is a pair: a range and its test

### Total for either of two values
- ask: sum where either, total for any of these
- functions: SUMIFS, SUMPRODUCT
- use when: you want the total for rows where a column equals one value OR another
- example: =SUMIFS(D2:D13,B2:B13,"North")+SUMIFS(D2:D13,B2:B13,"South")
- example: =SUMPRODUCT(((B2:B13="North")+(B2:B13="South"))*D2:D13)

### Multiply two columns and add up
- ask: revenue when there is no revenue column, quantity times price, multiply two columns and add up, total value of quantity times price, sum of the products of two columns
- functions: SUMPRODUCT
- use when: you want the total of quantity times price across rows (there is no revenue column)
- example: =SUMPRODUCT(D2:D13,E2:E13)
- example: =SUMPRODUCT((B2:B13="North")*D2:D13*E2:E13)
- notes: the second form adds a condition

### Percentage of the total
- ask: share of the total, percent of total, what percentage is this, contribution, percent share, percent of the total, percentage of all, what percent of the total, what share of the total
- functions: SUM
- use when: you want each value as a share of the column total
- example: =D2/SUM($D$2:$D$13)
- example: =SUMIFS(D2:D13,B2:B13,"North")/SUM(D2:D13)
- notes: lock the total range with $; format the result as a percentage

### Running total
- ask: running total, cumulative sum, cumulative total, total so far, year to date running, balance
- functions: SUM
- use when: you want the total up to and including the current row
- example: =SUM($D$2:D2)
- notes: copy the formula down; the first cell is anchored with $, the last moves

### Total of the visible rows after filtering
- ask: total of the filtered rows, sum of visible cells, total after filter, subtotal
- functions: SUBTOTAL
- use when: the data is filtered and only the visible rows should be added
- example: =SUBTOTAL(109,D2:D13)

## Counts

### Count rows that meet one condition
- ask: how many, count where, count the cells equal to, how many times does it appear, count of rows, how many are equal to, how many are greater than, number of rows where
- functions: COUNTIF
- use when: you want the number of rows where a column equals a value or meets a test
- example: =COUNTIF(B2:B13,"North")
- example: =COUNTIF(D2:D13,">100")
- notes: this counts ROWS. For a quantity inside one order use a lookup; to add up quantities use SUMIFS

### Count rows that meet several conditions
- ask: count with two conditions, number of rows where both, count between two dates, count with more than one condition, count where one column is over a number and another equals a value, count the rows that match both, how many rows match all of these
- functions: COUNTIFS
- use when: you want the number of rows that meet two or more conditions together
- example: =COUNTIFS(B2:B13,"North",C2:C13,"Pen")
- example: =COUNTIFS(D2:D13,">=50",D2:D13,"<=150")

### Count the filled cells
- ask: how many entries, count the names, how many rows have data, number of filled cells, count non-empty
- functions: COUNTA
- use when: you want the number of cells that are not empty
- example: =COUNTA(C2:C13)

### Count the empty cells
- ask: how many are empty, count blanks, missing values, how many have no notes
- functions: COUNTBLANK
- use when: you want the number of empty cells
- example: =COUNTBLANK(H2:H13)

### Count cells that contain some text
- ask: count cells containing, count that contain a word, count text that starts with, how many have the word in their name, count the names that include, count cells that include some text
- functions: COUNTIF
- use when: you want to count cells whose text contains or starts with something
- example: =COUNTIF(G2:G13,"*Corp*")
- example: =COUNTIF(G2:G13,"A*")
- notes: * stands for any characters, ? for exactly one

### Count the different values
- ask: how many unique, count distinct, unique count, how many different values, number of different entries, how many unique names, how many different values, number of different entries, how many unique names
- functions: UNIQUE, COUNTA, SUMPRODUCT, COUNTIF
- use when: you want to know how many different values a column has
- example: =COUNTA(UNIQUE(G2:G13))
- example: =SUMPRODUCT(1/COUNTIF(G2:G13,G2:G13))
- notes: the second form works in older Excel too

### Check whether a value exists in a list
- ask: is it in the list, does it exist, is this id present, yes or no if found, exists in the list, present in the range, already listed, found in the column, appears in the list, is in the list
- functions: COUNTIF, ISNUMBER, MATCH
- use when: you want TRUE or FALSE for whether a value appears in a column
- example: =COUNTIF(A2:A13,1005)>0
- example: =ISNUMBER(MATCH("Acme Corp",G2:G13,0))

## Averages

### Average of a column
- ask: average, mean, typical value
- functions: AVERAGE
- use when: you want the mean of a column
- example: =AVERAGE(D2:D13)

### Average for one group
- ask: mean per group, average where, average for one group, average where another column equals, average for each group
- functions: AVERAGEIF, AVERAGEIFS
- use when: you want the average of a column for the rows that meet a condition
- example: =AVERAGEIF(B2:B13,"North",D2:D13)
- example: =AVERAGEIFS(D2:D13,B2:B13,"North",C2:C13,"Pen")
- notes: wrap in IFERROR when a group may have no rows

### Weighted average
- ask: weighted average, average weighted by quantity, weighted mean, average weighted by a second column
- functions: SUMPRODUCT, SUM
- use when: values count in proportion to a weight such as quantity
- example: =SUMPRODUCT(E2:E13,D2:D13)/SUM(D2:D13)

### Average without the highest and lowest
- ask: trimmed average, average ignoring outliers, average without extremes
- functions: TRIMMEAN
- use when: you want an average that ignores a share of the extreme values
- example: =TRIMMEAN(D2:D13,0.2)
