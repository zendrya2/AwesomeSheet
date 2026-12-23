# Recipes: lookups, ranking and top values

Finding a specific value, the best or worst rows, and positions in a list. Demo sheet: see [../README.md](../README.md); the second sheet is Targets (A=Region, B=Manager, C=Target).

## Lookups

### Look up a value by its id
- ask: look up, what is the, value for, details of, match the id, who is the, what is the value for, who is responsible for, find the matching row, the value belonging to
- functions: VLOOKUP, XLOOKUP, INDEX, MATCH
- use when: you know an id or name and want one value from the same row (a specific row, not a count of rows)
- example: =VLOOKUP(1005,A2:H13,4,FALSE)
- example: =XLOOKUP(1005,A2:A13,D2:D13)
- example: =INDEX(D2:D13,MATCH(1005,A2:A13,0))
- notes: a question about one specific order or customer is a LOOKUP; COUNTIF counts many rows and SUMIFS adds many rows

### Look up a value to the left of the search column
- ask: lookup to the left, find the id for a name, reverse lookup, return a column before the key
- functions: INDEX, MATCH, XLOOKUP
- use when: the value you want is in a column to the LEFT of the column you search in
- example: =INDEX(A2:A13,MATCH("Acme Corp",G2:G13,0))
- example: =XLOOKUP("Acme Corp",G2:G13,A2:A13)
- notes: VLOOKUP cannot do this

### Look up with two conditions
- ask: lookup with two criteria, match on two columns, multiple criteria lookup
- functions: XLOOKUP, INDEX, MATCH, SUMIFS
- use when: a row is identified by a combination of two columns
- example: =XLOOKUP(1,(B2:B13="North")*(C2:C13="Pen"),D2:D13,"none")
- example: =SUMIFS(D2:D13,B2:B13,"North",C2:C13,"Pen")
- notes: the second form works when each combination appears once and the result is a number

### Look up a value on another sheet
- ask: lookup from another sheet, get the value from the other sheet, match with the other sheet, pull from another tab, who is the, who is the, what is the value for, who is responsible for, the value belonging to
- functions: VLOOKUP, XLOOKUP
- use when: the table you search is on another sheet
- example: =VLOOKUP(B2,Targets!A2:C5,3,FALSE)
- example: =XLOOKUP(B2,Targets!A2:A5,Targets!B2:B5,"none")
- notes: put the sheet name and ! in front of the range; quote names with spaces: 'Region Targets'!A2:C5

### Name of the row with the largest or smallest value
- ask: who has the most, name of the top seller, who is the highest
- functions: INDEX, MATCH, MAX, MIN
- use when: you want a label (name, product, region) belonging to the biggest or smallest number
- example: =INDEX(C2:C13,MATCH(MAX(D2:D13),D2:D13,0))
- example: =INDEX(G2:G13,MATCH(MIN(D2:D13),D2:D13,0))
- notes: the first row with that value wins when there are ties

### Name of the group with the largest total
- ask: which group has the largest total, best group by total, top group by total, which one has the highest total
- functions: INDEX, MATCH, MAX, SUMIFS, UNIQUE
- use when: you need the group whose total is the largest
- example: =INDEX(UNIQUE(B2:B13),MATCH(MAX(SUMIFS(D2:D13,B2:B13,UNIQUE(B2:B13))),SUMIFS(D2:D13,B2:B13,UNIQUE(B2:B13)),0))

### Last value in a column
- ask: last entry, latest value, last number in the column, most recent value
- functions: LOOKUP, INDEX, COUNTA
- use when: you want the final non-empty value of a column
- example: =LOOKUP(2,1/(D2:D13<>""),D2:D13)
- example: =INDEX(D2:D13,COUNTA(D2:D13))

### Pick a band or grade from a number
- ask: grade, band, tier, bronze silver gold, what bracket
- functions: IFS, LOOKUP, XLOOKUP
- use when: a number falls into ranges and you want the label of its range
- example: =IFS(D2>=150,"A",D2>=100,"B",D2>=50,"C",TRUE,"D")
- example: =LOOKUP(D2,{0,50,100,150},{"D","C","B","A"})
- notes: LOOKUP needs the lower limits sorted ascending

### List all the matches
- ask: show every row where, extract the matching rows, filter into a list, list all, show all the rows, every row where, all the rows for
- functions: FILTER
- use when: more than one row can match and you want them all
- example: =FILTER(A2:D13,B2:B13="North")
- example: =FILTER(G2:G13,(B2:B13="North")*(D2:D13>100),"none")
- notes: the result spills into several cells

## Ranking and top values

### Rank of a value
- ask: rank, position, what place, where does this stand
- functions: RANK.EQ
- use when: you want each value's position in its column
- example: =RANK.EQ(D2,$D$2:$D$13,0)
- notes: 0 = largest is first; lock the range with $

### The nth largest or smallest value
- ask: second largest, third highest, 2nd smallest, top 3, nth largest, runner up
- functions: LARGE, SMALL
- use when: you want the value at a given rank
- example: =LARGE(D2:D13,2)
- example: =SMALL(D2:D13,3)

### Sum of the top values
- ask: total of the top 3, sum of the five largest, top 3 combined, bottom 3 total
- functions: SUM, LARGE, SMALL
- use when: you want to add the biggest or smallest few values
- example: =SUM(LARGE(D2:D13,{1,2,3}))
- example: =SUM(SMALL(D2:D13,{1,2,3}))

### Top N rows as a list
- ask: list the five biggest, best performers list, leaderboard
- functions: TAKE, SORT, SORTBY
- use when: you want the first few rows after sorting by a column
- example: =TAKE(SORT(A2:D13,4,-1),3)
- example: =TAKE(SORTBY(C2:C13,D2:D13,-1),3)

### Is the value above or below average
- ask: above average, below average, compared to the average, flag the high ones, better than average
- functions: IF, AVERAGE
- use when: you want to label values relative to the column average
- example: =IF(D2>AVERAGE($D$2:$D$13),"Above","Below")

### Highest or lowest for a group
- ask: highest for one group, largest value for a group, maximum where, lowest value for one group, smallest value where, max if, min if
- functions: MAXIFS, MINIFS
- use when: you want the biggest or smallest value among rows that match a condition
- example: =MAXIFS(D2:D13,B2:B13,"North")
- example: =MINIFS(E2:E13,C2:C13,"Pen")

### Percentile and quartile
- ask: 90th percentile, top 10 percent threshold, upper quartile, median and quartiles
- functions: PERCENTILE.INC, QUARTILE.INC
- use when: you want the cut-off value for a share of the data
- example: =PERCENTILE.INC(D2:D13,0.9)
- example: =QUARTILE.INC(D2:D13,3)
