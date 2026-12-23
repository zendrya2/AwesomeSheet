# Recipes: conditions, percentages, growth, lists, other sheets and finance

Demo sheet: see [../README.md](../README.md); the second sheet is Targets (A=Region, B=Manager, C=Target).

## Conditions

### Label by a threshold
- ask: label as high or low, pass or fail, mark as, if over then, yes or no, good or bad
- functions: IF
- use when: you want one of two results depending on a test
- example: =IF(D2>100,"High","Low")
- example: =IF(D2>=100,"Yes","No")
- notes: text results go in quotes

### Several bands or grades
- ask: grade, tiers, bands, bronze silver gold, categorise by range, small medium large, rating by score
- functions: IFS
- use when: more than two outcomes depend on ranges of a number
- example: =IFS(D2>=150,"Large",D2>=75,"Medium",TRUE,"Small")
- notes: the last TRUE is the catch-all

### More than one test at once
- ask: both conditions, if any of, and or, all of these
- functions: IF, AND, OR
- use when: a result depends on several tests together
- example: =IF(AND(B2="North",D2>100),"Priority","")
- example: =IF(OR(B2="North",B2="South"),"Domestic","Export")

### Turn codes into names
- ask: map the codes to names, translate abbreviations, convert the code to a label, replace values using a list
- functions: SWITCH, VLOOKUP, XLOOKUP
- use when: a short list of values should be replaced by other values
- example: =SWITCH(B2,"North","N","South","S","East","E","W")
- example: =XLOOKUP(B2,Targets!A2:A5,Targets!B2:B5,"none")
- notes: for a longer list keep the mapping in a table and look it up

## Percentages and growth

### Percent change
- ask: percent change, growth, increase from last month, how much did it go up, change since, percentage difference between two values
- functions: none
- use when: you want how much a value changed relative to the old value
- example: =(D3-D2)/D2
- example: =IFERROR((D3-D2)/D2,0)
- notes: format the cell as a percentage; the old value is the denominator

### Add or take off a percentage
- ask: add 10 percent, add vat, increase by 5 percent, discount of 15 percent, take off 20 percent
- functions: none
- use when: you want a value raised or lowered by a percentage
- example: =E2*1.1
- example: =E2*(1-0.15)
- example: =E2/1.2
- notes: the last form takes 20 percent tax OFF a price that already includes it

### Margin and markup
- ask: profit margin, margin percent, markup, gross profit
- functions: none
- use when: you have revenue and cost and want the profit share
- example: =(D2-E2)/D2
- example: =(D2-E2)/E2
- notes: margin divides by the selling price, markup by the cost

### Compound growth
- ask: compound growth, growth over several years, value after 5 years at 5 percent, annual growth rate, cagr
- functions: POWER, RRI, FV
- use when: a value grows by a rate each period
- example: =D2*POWER(1+0.05,5)
- example: =RRI(5,D2,D13)
- example: =FV(5%,5,0,-D2)
- notes: RRI gives the yearly growth rate between two values

### Rounding
- ask: round to 2 decimals, round to the nearest whole number, round to the nearest 10, round up, round down
- functions: ROUND, ROUNDUP, ROUNDDOWN, MROUND
- use when: you want a rounded result
- example: =ROUND(D2*E2,2)
- example: =ROUNDUP(D2/12,0)
- example: =MROUND(D2,5)

## Lists and tables

### List of unique values
- ask: unique list, distinct values, remove duplicates from a list
- functions: UNIQUE, SORT
- use when: you want each value of a column once
- example: =UNIQUE(B2:B13)
- example: =SORT(UNIQUE(G2:G13))
- notes: the list spills into the cells below

### Summary table by group
- ask: summary table, pivot table with formulas, total for each group, breakdown by, group and total, totals per group
- functions: UNIQUE, SUMIFS
- use when: you want a small table with one row per group and a total next to each
- example: =SUMIFS($D$2:$D$13,$B$2:$B$13,UNIQUE($B$2:$B$13))
- example: =SUMIFS(D2:D13,B2:B13,"North")
- notes: put =UNIQUE(B2:B13) in one column and the total formula in the next, or write one SUMIFS per group

### Sort a table
- ask: alphabetical, largest first, sorted copy
- functions: SORT, SORTBY
- use when: you want a sorted copy of a range (Data > Sort sorts the original)
- example: =SORT(A2:D13,4,-1)
- example: =SORTBY(C2:C13,D2:D13,-1)

### Keep only some columns or rows
- ask: only the first and fourth column, skip the header row, pick columns, first three rows, drop the last row
- functions: CHOOSECOLS, TAKE, DROP
- use when: you want part of a range
- example: =CHOOSECOLS(A2:H13,1,4)
- example: =TAKE(A2:H13,3)
- example: =DROP(A1:H13,1)

### Numbers or dates in a series
- ask: list of numbers 1 to 10, sequence, series of dates, every week, count up, row numbers
- functions: SEQUENCE
- use when: you want consecutive numbers or dates
- example: =SEQUENCE(10)
- example: =SEQUENCE(12,1,DATE(2025,1,1),7)

## Other sheets

### Refer to a cell or range on another sheet
- ask: from the other sheet, reference another sheet, use the value from sheet, pull from another tab
- functions: none
- use when: the data you need is on a different sheet
- example: =Targets!C2
- example: =SUM(Targets!C2:C5)
- notes: put the sheet name and ! in front; names with spaces need quotes: 'Region Targets'!C2

### Compare actual with a target on another sheet
- ask: versus target, actual against target, percent of target, how close to the target, target achievement per group
- functions: SUMIFS, VLOOKUP, XLOOKUP
- use when: the totals are on one sheet and the targets on another
- example: =SUMIFS(D2:D13,B2:B13,"North")/VLOOKUP("North",Targets!A2:C5,3,FALSE)
- example: =SUMIFS(D2:D13,B2:B13,"North")-XLOOKUP("North",Targets!A2:A5,Targets!C2:C5)

## Money

### Loan or mortgage payment
- ask: monthly payment, loan payment, mortgage, instalment, how much do I pay each month, car loan, repayment
- functions: PMT
- use when: you know the amount, the yearly rate and the number of months
- example: =PMT(5%/12,60,-20000)
- notes: divide the yearly rate by 12 for monthly payments

### Savings growth
- ask: how much will I have, savings after 10 years, future value, balance with monthly deposits, compound interest
- functions: FV
- use when: you save regularly or leave a sum to earn interest
- example: =FV(4%/12,120,-200)
- example: =FV(5%,10,0,-1000)

### Investment return
- ask: net present value, internal rate of return, is the investment worth it, return of the cash flows, npv, irr
- functions: NPV, IRR
- use when: you have a list of yearly cash flows
- example: =NPV(8%,I3:I7)+I2
- example: =IRR(I2:I7)
- notes: the first value (the investment) is negative; NPV discounts from the first period, so the starting amount is added outside it
