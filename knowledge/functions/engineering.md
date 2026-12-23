# Engineering

Unit conversion, number bases, bit operations, complex numbers and special functions.

## Unit conversion

### CONVERT
- syntax: CONVERT(number, from_unit, to_unit)
- use when: you want a measurement converted between units (length, weight, temperature, time, volume)
- ask: convert measurements, change kilometres to miles, kg to pounds, celsius to fahrenheit, inches to centimetres, litres to gallons, hours to minutes
- example: =CONVERT(100,"km","mi")
- example: =CONVERT(D2,"kg","lbm")
- example: =CONVERT(20,"C","F")
- notes: unit codes: m, km, mi, in, ft, yd, g, kg, lbm, oz, C, F, K, hr, min, sec, l, gal; codes are case sensitive

## Number base conversion

| BIN2DEC | BIN2DEC(number) | binary number to decimal | binary to decimal |
| BIN2HEX | BIN2HEX(number, [places]) | binary number to hexadecimal | binary to hex |
| BIN2OCT | BIN2OCT(number, [places]) | binary number to octal | binary to octal |
| DEC2BIN | DEC2BIN(number, [places]) | decimal number to binary | decimal to binary |
| DEC2HEX | DEC2HEX(number, [places]) | decimal number to hexadecimal | decimal to hex |
| DEC2OCT | DEC2OCT(number, [places]) | decimal number to octal | decimal to octal |
| HEX2BIN | HEX2BIN(number, [places]) | hexadecimal number to binary | hex to binary |
| HEX2DEC | HEX2DEC(number) | hexadecimal number to decimal | hex to decimal |
| HEX2OCT | HEX2OCT(number, [places]) | hexadecimal number to octal | hex to octal |
| OCT2BIN | OCT2BIN(number, [places]) | octal number to binary | octal to binary |
| OCT2DEC | OCT2DEC(number) | octal number to decimal | octal to decimal |
| OCT2HEX | OCT2HEX(number, [places]) | octal number to hexadecimal | octal to hex |

## Bit operations

| BITAND | BITAND(number1, number2) | bitwise AND of two numbers | bitwise and |
| BITOR | BITOR(number1, number2) | bitwise OR of two numbers | bitwise or |
| BITXOR | BITXOR(number1, number2) | bitwise exclusive OR of two numbers | bitwise xor |
| BITLSHIFT | BITLSHIFT(number, shift_amount) | shift the bits of a number to the left | shift left |
| BITRSHIFT | BITRSHIFT(number, shift_amount) | shift the bits of a number to the right | shift right |

## Compare numbers

| DELTA | DELTA(number1, [number2]) | 1 when two numbers are equal, otherwise 0 | are equal, kronecker delta |
| GESTEP | GESTEP(number, [step]) | 1 when a number is at least a threshold, otherwise 0 | at least a threshold, step function |

## Complex numbers

| COMPLEX | COMPLEX(real_num, i_num, [suffix]) | build a complex number from real and imaginary parts | make complex number |
| IMABS | IMABS(inumber) | absolute value (modulus) of a complex number | complex magnitude |
| IMAGINARY | IMAGINARY(inumber) | imaginary part of a complex number | imaginary part |
| IMREAL | IMREAL(inumber) | real part of a complex number | real part |
| IMARGUMENT | IMARGUMENT(inumber) | angle of a complex number in radians | complex angle |
| IMCONJUGATE | IMCONJUGATE(inumber) | complex conjugate | conjugate |
| IMSUM | IMSUM(inumber1, [inumber2], ...) | sum of complex numbers | add complex numbers |
| IMSUB | IMSUB(inumber1, inumber2) | difference of two complex numbers | subtract complex numbers |
| IMPRODUCT | IMPRODUCT(inumber1, [inumber2], ...) | product of complex numbers | multiply complex numbers |
| IMDIV | IMDIV(inumber1, inumber2) | quotient of two complex numbers | divide complex numbers |
| IMPOWER | IMPOWER(inumber, number) | complex number raised to a power | complex power |
| IMSQRT | IMSQRT(inumber) | square root of a complex number | complex square root |
| IMEXP | IMEXP(inumber) | exponential of a complex number | complex exponential |
| IMLN | IMLN(inumber) | natural logarithm of a complex number | complex natural log |
| IMLOG10 | IMLOG10(inumber) | base-10 logarithm of a complex number | complex log10 |
| IMLOG2 | IMLOG2(inumber) | base-2 logarithm of a complex number | complex log2 |
| IMSIN | IMSIN(inumber) | sine of a complex number | complex sine |
| IMCOS | IMCOS(inumber) | cosine of a complex number | complex cosine |
| IMTAN | IMTAN(inumber) | tangent of a complex number | complex tangent |
| IMSINH | IMSINH(inumber) | hyperbolic sine of a complex number | complex hyperbolic sine |
| IMCOSH | IMCOSH(inumber) | hyperbolic cosine of a complex number | complex hyperbolic cosine |
| IMCOT | IMCOT(inumber) | cotangent of a complex number | complex cotangent |
| IMCSC | IMCSC(inumber) | cosecant of a complex number | complex cosecant |
| IMCSCH | IMCSCH(inumber) | hyperbolic cosecant of a complex number | complex hyperbolic cosecant |
| IMSEC | IMSEC(inumber) | secant of a complex number | complex secant |
| IMSECH | IMSECH(inumber) | hyperbolic secant of a complex number | complex hyperbolic secant |

## Special functions

| BESSELI | BESSELI(x, n) | modified Bessel function In(x) | bessel i |
| BESSELJ | BESSELJ(x, n) | Bessel function Jn(x) | bessel j |
| BESSELK | BESSELK(x, n) | modified Bessel function Kn(x) | bessel k |
| BESSELY | BESSELY(x, n) | Bessel function Yn(x) | bessel y |
| ERF | ERF(lower_limit, [upper_limit]) | error function | error function |
| ERF.PRECISE | ERF.PRECISE(x) | error function (precise) | error function precise |
| ERFC | ERFC(x) | complementary error function | complementary error function |
| ERFC.PRECISE | ERFC.PRECISE(x) | complementary error function (precise) | complementary error function precise |
