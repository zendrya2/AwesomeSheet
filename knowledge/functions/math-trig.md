# Math & trig

Totals, rounding, arithmetic, trigonometry, random numbers and matrices. Examples use the demo sheet described in [../README.md](../README.md): headers in row 1, data in rows 2 to 13, A=Order ID, B=Region, C=Product, D=Units, E=Price, F=Date, G=Customer, H=Notes.

## Totals and products

### SUM
- syntax: SUM(number1, [number2], ...)
- use when: you want the total of numbers, a column, a row or a block
- ask: total, sum, add up, grand total, sum of a column, how much in total, combined
- example: =SUM(D2:D13)
- example: =SUM(D2:D13,E2:E13)
- notes: ignores text and empty cells; for a total that depends on a condition use SUMIFS
- instead: SUMIFS when only some rows count, SUBTOTAL when rows may be filtered out

### SUMIF
- syntax: SUMIF(range, criteria, [sum_range])
- use when: you want the total of a column for the rows where one other column meets ONE condition
- ask: total where, sum if, add up only the
- example: =SUMIF(B2:B13,"North",D2:D13)
- example: =SUMIF(D2:D13,">100")
- notes: the test range comes first and the range to add comes last (the opposite of SUMIFS); wildcards ? and * work in text criteria
- instead: SUMIFS for two or more conditions

### SUMIFS
- syntax: SUMIFS(sum_range, criteria_range1, criteria1, [criteria_range2, criteria2], ...)
- use when: you want the total of a column for the rows that meet one or more conditions at the same time
- ask: total for, sum where, add up only rows where, sum with several conditions, total between two dates, total for a given value, total where another column equals, sum for one group
- example: =SUMIFS(D2:D13,B2:B13,"North")
- example: =SUMIFS(D2:D13,B2:B13,"North",C2:C13,"Pen")
- example: =SUMIFS(D2:D13,F2:F13,">="&DATE(2025,2,1),F2:F13,"<"&DATE(2025,3,1))
- notes: the range to add comes first; all ranges must have the same size; comparison operators go inside quotes (">=100"); join an operator to a cell with & (">"&G1); dates must be compared with DATE(year,month,day), never as text
- instead: SUMPRODUCT for OR conditions or calculations inside the test

### SUMPRODUCT
- syntax: SUMPRODUCT(array1, [array2], ...)
- use when: you want a total of products (quantity times price), a weighted total, or a conditional total that SUMIFS cannot express
- ask: revenue when there is no revenue column, quantity times price, weighted average, sum of products, multiply and add up, total value, count with or condition
- example: =SUMPRODUCT(D2:D13,E2:E13)
- example: =SUMPRODUCT((B2:B13="North")*D2:D13*E2:E13)
- example: =SUMPRODUCT(D2:D13,E2:E13)/SUM(D2:D13)
- notes: conditions multiply (AND) or add (OR) when written as (range="x")*(range2="y"); ranges must have the same size
- instead: SUMIFS when a plain condition is enough

### SUBTOTAL
- syntax: SUBTOTAL(function_num, ref1, [ref2], ...)
- use when: you want a total, count or average that follows a filter (hidden rows are left out)
- ask: total of the filtered rows, sum of visible rows, subtotal, count visible
- example: =SUBTOTAL(109,D2:D13)
- example: =SUBTOTAL(103,A2:A13)
- notes: 9 = SUM, 1 = AVERAGE, 2 = COUNT, 3 = COUNTA, 4 = MAX, 5 = MIN; add 100 (109, 101, ...) to also ignore manually hidden rows

### AGGREGATE
- syntax: AGGREGATE(function_num, options, ref1, [ref2], ...)
- use when: you want a total, average, largest value and so on that ignores errors or hidden rows
- ask: sum ignoring errors, largest ignoring errors, aggregate, ignore #N/A
- example: =AGGREGATE(9,6,D2:D13)
- example: =AGGREGATE(14,6,D2:D13,1)
- notes: option 6 ignores error values, 5 ignores hidden rows, 7 ignores both; 9 = SUM, 14 = LARGE, 15 = SMALL

### PRODUCT
- syntax: PRODUCT(number1, [number2], ...)
- use when: you want to multiply numbers together
- ask: multiply, multiply all, compound growth factor
- example: =PRODUCT(D2:D4)
- notes: ignores text and empty cells

| SUMSQ | SUMSQ(number1, [number2], ...) | sum of the squares of the numbers | sum of squares |
| SUMX2MY2 | SUMX2MY2(array_x, array_y) | sum of x squared minus y squared for paired arrays | difference of squares |
| SUMX2PY2 | SUMX2PY2(array_x, array_y) | sum of x squared plus y squared for paired arrays | sum of squares of two arrays |
| SUMXMY2 | SUMXMY2(array_x, array_y) | sum of squared differences between paired arrays | squared differences, error sum of squares |
| SERIESSUM | SERIESSUM(x, n, m, coefficients) | sum of a power series a1*x^n + a2*x^(n+m) + ... | power series |

## Rounding

### ROUND
- syntax: ROUND(number, num_digits)
- use when: you want a number rounded to a given number of decimals (0 = whole number, -1 = tens)
- ask: round, round to 2 decimals, round to the nearest whole number, round to the nearest ten, two decimal places
- example: =ROUND(E2*D2,2)
- example: =ROUND(1234.567,-2)
- notes: 5 and above rounds away from zero; the value itself changes, unlike a number format
- instead: ROUNDUP / ROUNDDOWN to force a direction, MROUND to round to a multiple

### ROUNDUP
- syntax: ROUNDUP(number, num_digits)
- use when: you want to always round away from zero to a given number of decimals
- ask: round up, always round up, round up to the next whole number, ceiling to decimals
- example: =ROUNDUP(D2/12,0)
- notes: 3.1 becomes 4 with 0 digits

### ROUNDDOWN
- syntax: ROUNDDOWN(number, num_digits)
- use when: you want to always round toward zero (cut off decimals)
- ask: round down, cut off decimals, drop the decimals, truncate to 2 decimals
- example: =ROUNDDOWN(E2*D2,1)
- instead: INT rounds down to a whole number for negative numbers too

### MROUND
- syntax: MROUND(number, multiple)
- use when: you want the nearest multiple of some step, such as 5 or 0.05 or 15 minutes
- ask: round to the nearest 5, round to nearest 0.05, round to a multiple, nearest quarter hour
- example: =MROUND(D2,5)
- notes: number and multiple must have the same sign

### CEILING
- syntax: CEILING(number, significance)
- use when: you want to round UP to the next multiple of a step (price ending, pack size, bulk packs)
- ask: round up to a multiple, next multiple of, how many boxes of 12, round up to the next 5
- example: =CEILING(D2,10)
- example: =CEILING(D2/12,1)
- instead: ROUNDUP for decimals

### FLOOR
- syntax: FLOOR(number, significance)
- use when: you want to round DOWN to a multiple of a step
- ask: round down to a multiple, round down to the nearest 10, full boxes of 12
- example: =FLOOR(D2,10)

### INT
- syntax: INT(number)
- use when: you want the whole-number part, rounding down (toward minus infinity)
- ask: whole number part, integer part, remove decimals, round down to integer
- example: =INT(D2*E2)
- notes: INT(-1.5) is -2; use TRUNC to cut toward zero

### TRUNC
- syntax: TRUNC(number, [num_digits])
- use when: you want to cut off decimals without rounding
- ask: truncate, cut off the decimals, keep two decimals without rounding, remove the fraction
- example: =TRUNC(D2*E2,1)

| CEILING.MATH | CEILING.MATH(number, [significance], [mode]) | round up to a multiple; negative numbers can round toward or away from zero | round up multiple |
| CEILING.PRECISE | CEILING.PRECISE(number, [significance]) | round up to a multiple regardless of sign | round up multiple |
| ISO.CEILING | ISO.CEILING(number, [significance]) | round up to a multiple regardless of sign (ISO) | round up multiple |
| FLOOR.MATH | FLOOR.MATH(number, [significance], [mode]) | round down to a multiple | round down multiple |
| FLOOR.PRECISE | FLOOR.PRECISE(number, [significance]) | round down to a multiple regardless of sign | round down multiple |
| EVEN | EVEN(number) | round up to the next even whole number | next even number |
| ODD | ODD(number) | round up to the next odd whole number | next odd number |

## Arithmetic

### ABS
- syntax: ABS(number)
- use when: you want the size of a number without its sign (distance, absolute difference)
- ask: absolute value, remove the minus sign, difference regardless of sign, how far apart
- example: =ABS(D2-D3)

### MOD
- syntax: MOD(number, divisor)
- use when: you want the remainder after dividing, or you need every nth row, even/odd tests or cycles
- ask: remainder, every other row, every 3rd row, is it even, modulo, left over after dividing
- example: =MOD(A2,2)
- example: =MOD(ROW(),3)=0
- notes: MOD(x,2)=0 tests for even numbers

### QUOTIENT
- syntax: QUOTIENT(numerator, denominator)
- use when: you want the whole-number part of a division (how many full groups)
- ask: how many full, whole number of times it fits, integer division, how many complete boxes
- example: =QUOTIENT(D2,12)

### POWER
- syntax: POWER(number, power)
- use when: you want a number raised to a power (squares, compound growth)
- ask: raise to the power, squared, cubed, to the power of, exponent
- example: =POWER(E2,2)
- example: =D2*POWER(1+0.05,3)
- notes: the same as number^power

### SQRT
- syntax: SQRT(number)
- use when: you want the square root
- ask: square root, sqrt, root of
- example: =SQRT(D2)

| SIGN | SIGN(number) | 1 for positive, 0 for zero, -1 for negative numbers | sign, positive or negative |
| EXP | EXP(number) | e raised to a power | exponential, e to the power |
| LN | LN(number) | natural logarithm | natural log, ln |
| LOG | LOG(number, [base]) | logarithm to a base (10 by default) | logarithm, log base |
| LOG10 | LOG10(number) | base-10 logarithm | log10, logarithm base 10 |
| FACT | FACT(number) | factorial of a whole number | factorial |
| FACTDOUBLE | FACTDOUBLE(number) | double factorial (n * (n-2) * ...) | double factorial |
| GCD | GCD(number1, [number2], ...) | greatest common divisor | greatest common divisor, highest common factor |
| LCM | LCM(number1, [number2], ...) | least common multiple | least common multiple, lowest common multiple |
| COMBIN | COMBIN(number, number_chosen) | number of combinations (order does not matter) | combinations, choose, n choose k |
| COMBINA | COMBINA(number, number_chosen) | number of combinations with repetition | combinations with repetition |
| MULTINOMIAL | MULTINOMIAL(number1, [number2], ...) | multinomial coefficient | multinomial |
| PI | PI() | the number pi, 3.14159... | pi, circle |
| SQRTPI | SQRTPI(number) | square root of number times pi | sqrt pi |

## Trigonometry

| SIN | SIN(number) | sine of an angle in radians | sine |
| COS | COS(number) | cosine of an angle in radians | cosine |
| TAN | TAN(number) | tangent of an angle in radians | tangent |
| ASIN | ASIN(number) | inverse sine, result in radians | arcsine, inverse sine |
| ACOS | ACOS(number) | inverse cosine, result in radians | arccosine, inverse cosine |
| ATAN | ATAN(number) | inverse tangent, result in radians | arctangent, inverse tangent |
| ATAN2 | ATAN2(x_num, y_num) | angle of a point (x, y) in radians | angle of a point, arctangent of y over x |
| SINH | SINH(number) | hyperbolic sine | hyperbolic sine |
| COSH | COSH(number) | hyperbolic cosine | hyperbolic cosine |
| TANH | TANH(number) | hyperbolic tangent | hyperbolic tangent |
| ASINH | ASINH(number) | inverse hyperbolic sine | inverse hyperbolic sine |
| ACOSH | ACOSH(number) | inverse hyperbolic cosine | inverse hyperbolic cosine |
| ATANH | ATANH(number) | inverse hyperbolic tangent | inverse hyperbolic tangent |
| SEC | SEC(number) | secant of an angle in radians | secant |
| CSC | CSC(number) | cosecant of an angle in radians | cosecant |
| COT | COT(number) | cotangent of an angle in radians | cotangent |
| SECH | SECH(number) | hyperbolic secant | hyperbolic secant |
| CSCH | CSCH(number) | hyperbolic cosecant | hyperbolic cosecant |
| COTH | COTH(number) | hyperbolic cotangent | hyperbolic cotangent |
| ACOT | ACOT(number) | inverse cotangent | arccotangent |
| ACOTH | ACOTH(number) | inverse hyperbolic cotangent | inverse hyperbolic cotangent |
| DEGREES | DEGREES(angle) | convert radians to degrees | radians to degrees |
| RADIANS | RADIANS(angle) | convert degrees to radians | degrees to radians |

## Random numbers and sequences

### RAND
- syntax: RAND()
- use when: you want a random decimal between 0 and 1 that changes on every recalculation
- ask: random number, random decimal, random between 0 and 1, dice, shuffle
- example: =RAND()
- notes: changes every time the sheet recalculates; copy and paste as values to freeze it

### RANDBETWEEN
- syntax: RANDBETWEEN(bottom, top)
- use when: you want a random whole number between two limits
- ask: random whole number, random between 1 and 100, pick a random number, lottery, random integer
- example: =RANDBETWEEN(1,100)

### SEQUENCE
- syntax: SEQUENCE(rows, [columns], [start], [step])
- use when: you want a list or grid of consecutive numbers that fills several cells at once
- ask: list of numbers, numbers from 1 to 10, count from 1, series of numbers, row numbers
- example: =SEQUENCE(10)
- example: =SEQUENCE(5,1,100,10)
- notes: fills the cells below and to the right by itself

| RANDARRAY | RANDARRAY([rows], [columns], [min], [max], [whole_number]) | a block of random numbers | random numbers block, random array |

## Matrices

| MMULT | MMULT(array1, array2) | matrix product of two arrays | matrix multiply |
| MDETERM | MDETERM(array) | determinant of a square matrix | determinant |
| MINVERSE | MINVERSE(array) | inverse of a square matrix | matrix inverse |
| MUNIT | MUNIT(dimension) | identity matrix of a given size | identity matrix |

## Number systems

| ROMAN | ROMAN(number, [form]) | number written as Roman numerals text | roman numerals |
| ARABIC | ARABIC(text) | Roman numeral text converted to a number | roman to number |
| BASE | BASE(number, radix, [min_length]) | number written in another base as text | convert to binary, convert to base |
| DECIMAL | DECIMAL(text, radix) | text in another base converted to a decimal number | convert from binary, base to decimal |
