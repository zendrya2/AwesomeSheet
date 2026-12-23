# Logical

Choosing between results, combining tests, handling errors, and naming parts of a formula. Demo sheet: see [../README.md](../README.md).

## Conditions

### IF
- syntax: IF(logical_test, [value_if_true], [value_if_false])
- use when: you want one result when a test is true and another when it is false
- ask: if, when, otherwise, label as, flag, mark as high, pass or fail, if the value is over, return yes or no
- example: =IF(D2>100,"High","Low")
- example: =IF(D2>=100,D2*E2*0.9,D2*E2)
- example: =IF(B2="North","Yes","No")
- notes: text in quotes; combine tests with AND / OR; nest an IF in value_if_false for a third outcome, or use IFS
- instead: IFS for several outcomes, SWITCH for exact matches

### IFS
- syntax: IFS(logical_test1, value_if_true1, [logical_test2, value_if_true2], ...)
- use when: you want to check several conditions in order and return the result of the first one that is true
- ask: grade bands, tiers, categorize by ranges, several conditions, A B C grade, bronze silver gold, if then elseif
- example: =IFS(D2>=150,"A",D2>=100,"B",D2>=50,"C",TRUE,"D")
- notes: end with TRUE as a catch-all; without it, no match gives #N/A

### SWITCH
- syntax: SWITCH(expression, value1, result1, [value2, result2], ..., [default])
- use when: you want to turn exact values into other values (codes into names)
- ask: map codes to names, translate values, if equals then, convert abbreviation, lookup small list
- example: =SWITCH(B2,"North","N","South","S","Other")
- notes: the last unpaired argument is the default

### IFERROR
- syntax: IFERROR(value, value_if_error)
- use when: you want to show something friendly (or 0, or blank) instead of an error
- ask: hide errors, replace errors with, if error, avoid #DIV/0!, show blank instead of error, fallback value
- example: =IFERROR(D2/E2,0)
- example: =IFERROR(VLOOKUP(A2,Targets!A2:C5,3,FALSE),"Not found")
- notes: it hides every kind of error, so use it on the part you expect to fail

### IFNA
- syntax: IFNA(value, value_if_na)
- use when: you want a fallback only when a lookup finds nothing (#N/A)
- ask: if not found, if lookup fails, not found message, if no match
- example: =IFNA(MATCH(1005,A2:A13,0),"Not found")

## Combine tests

### AND
- syntax: AND(logical1, [logical2], ...)
- use when: you want TRUE only when all conditions are true
- ask: both conditions, and, all of these, between two values, at the same time
- example: =IF(AND(D2>50,D2<150),"OK","Out of range")

### OR
- syntax: OR(logical1, [logical2], ...)
- use when: you want TRUE when at least one condition is true
- ask: either, any of, one of these, or
- example: =IF(OR(B2="North",B2="South"),"Yes","No")

### NOT
- syntax: NOT(logical)
- use when: you want to flip TRUE and FALSE
- ask: not, the opposite, is not equal, reverse the test
- example: =NOT(ISBLANK(H2))

| XOR | XOR(logical1, [logical2], ...) | TRUE when an odd number of conditions are true | exclusive or, only one of |
| TRUE | TRUE() | the logical value TRUE | true |
| FALSE | FALSE() | the logical value FALSE | false |

## Names and custom functions

### LET
- syntax: LET(name1, value1, [name2, value2], ..., calculation)
- use when: you want to name an intermediate result so a long formula is shorter and calculates it once
- ask: define a variable in a formula, reuse a value, name a calculation, avoid repeating, temporary name
- example: =LET(t,SUM(D2:D13),D2/t)
- example: =LET(r,D2*E2,IF(r>200,r*0.9,r))

| LAMBDA | LAMBDA([parameter1, ...], calculation) | create your own function inside a formula | custom function, reusable formula |
| MAP | MAP(array1, lambda) | apply a LAMBDA to each item of an array | apply to each, loop over a range |
| REDUCE | REDUCE([initial_value], array, lambda) | combine array items one by one into a single result | accumulate, running calculation |
| SCAN | SCAN([initial_value], array, lambda) | like REDUCE but returns every intermediate result | running total with lambda |
| BYROW | BYROW(array, lambda) | apply a LAMBDA to each row | per row calculation |
| BYCOL | BYCOL(array, lambda) | apply a LAMBDA to each column | per column calculation |
| MAKEARRAY | MAKEARRAY(rows, cols, lambda) | build an array by calculating each cell with a LAMBDA | generate a grid |
