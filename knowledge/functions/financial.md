# Financial

Loans and savings, investment returns, depreciation, bonds and securities. Amounts you pay out are negative and amounts you receive are positive. Rates must match the period: divide a yearly rate by 12 for monthly payments.

## Loans and savings

### PMT
- syntax: PMT(rate, nper, pv, [fv], [type])
- use when: you want the regular payment of a loan or the regular saving needed to reach a goal
- ask: monthly payment, loan payment, mortgage payment, instalment, repayment, car loan payment, how much per month
- example: =PMT(5%/12,60,-20000)
- example: =PMT(0.06/12,360,-250000)
- notes: rate per period (yearly rate / 12 for monthly), nper = number of payments, pv = the amount borrowed (enter it negative to get a positive payment, or leave the minus on the result)

### IPMT
- syntax: IPMT(rate, per, nper, pv, [fv], [type])
- use when: you want the interest part of one payment of a loan
- ask: interest portion of payment, how much interest in month 1, interest paid in the first payment
- example: =IPMT(5%/12,1,60,-20000)

### PPMT
- syntax: PPMT(rate, per, nper, pv, [fv], [type])
- use when: you want the principal (repayment) part of one payment of a loan
- ask: principal portion, how much of the payment reduces the loan, capital repayment in month 1
- example: =PPMT(5%/12,1,60,-20000)

### NPER
- syntax: NPER(rate, pmt, pv, [fv], [type])
- use when: you want to know how many payments it takes to pay off a loan or reach a savings goal
- ask: how many months to pay off, number of payments, how long to save, periods needed
- example: =NPER(5%/12,-400,20000)
- notes: the payment must be large enough to cover the interest, otherwise the result is an error

### RATE
- syntax: RATE(nper, pmt, pv, [fv], [type], [guess])
- use when: you want the interest rate per period of a loan or investment
- ask: interest rate of the loan, what rate, implied rate, find the interest rate, annual rate from payments
- example: =RATE(60,-377.4,20000)*12
- notes: multiply by 12 for a yearly rate when the periods are months

### PV
- syntax: PV(rate, nper, pmt, [fv], [type])
- use when: you want today's value of a series of future payments, or how much you can borrow for a given payment
- ask: present value, how much can I borrow, what is it worth today, loan amount for a payment
- example: =PV(5%/12,60,-377.42)

### FV
- syntax: FV(rate, nper, pmt, [pv], [type])
- use when: you want the future value of regular savings or of a lump sum that earns interest
- ask: future value, how much will I have, savings balance after, compound growth, value in 10 years
- example: =FV(4%/12,120,-200)
- example: =FV(5%,10,0,-1000)
- notes: money you pay in is negative, so the result is positive

| CUMIPMT | CUMIPMT(rate, nper, pv, start_period, end_period, type) | total interest paid between two periods | cumulative interest |
| CUMPRINC | CUMPRINC(rate, nper, pv, start_period, end_period, type) | total principal paid between two periods | cumulative principal |
| ISPMT | ISPMT(rate, per, nper, pv) | interest paid in a period of a loan with equal principal payments | interest straight line loan |
| PDURATION | PDURATION(rate, pv, fv) | periods needed for an investment to reach a value | how long to double |
| RRI | RRI(nper, pv, fv) | equivalent yearly growth rate between two values | cagr, compound annual growth rate |
| EFFECT | EFFECT(nominal_rate, npery) | effective yearly rate from a nominal rate | effective interest rate, apy |
| NOMINAL | NOMINAL(effect_rate, npery) | nominal yearly rate from an effective rate | nominal interest rate, apr |
| FVSCHEDULE | FVSCHEDULE(principal, schedule) | future value with a list of different rates | variable rate growth |

## Investment returns

### NPV
- syntax: NPV(rate, value1, [value2], ...)
- use when: you want today's value of a series of future cash flows
- ask: net present value, discounted cash flows, npv of the cash flows
- example: =NPV(8%,I3:I7)+I2
- notes: the first cash flow is assumed one period from now, so add the starting investment (a negative number, here I2) separately

### IRR
- syntax: IRR(values, [guess])
- use when: you want the yearly return rate of a series of cash flows at regular intervals
- ask: internal rate of return, irr, return on the investment, what rate makes npv zero
- example: =IRR(I2:I7)
- notes: needs at least one negative and one positive cash flow

### XNPV
- syntax: XNPV(rate, values, dates)
- use when: you want the net present value of cash flows that happen on specific dates
- ask: npv with dates, discounted value of dated cash flows
- example: =XNPV(8%,I2:I7,F2:F7)

### XIRR
- syntax: XIRR(values, dates, [guess])
- use when: you want the yearly return of cash flows that happen on specific dates
- ask: irr with dates, annualised return of dated cash flows
- example: =XIRR(I2:I7,F2:F7)

| MIRR | MIRR(values, finance_rate, reinvest_rate) | modified internal rate of return | mirr, return with reinvestment |

## Depreciation

### SLN
- syntax: SLN(cost, salvage, life)
- use when: you want straight-line depreciation per period
- ask: depreciation, straight line, yearly depreciation of an asset, write off per year
- example: =SLN(10000,1000,5)

| SYD | SYD(cost, salvage, life, per) | sum-of-years-digits depreciation for a period | sum of years digits |
| DB | DB(cost, salvage, life, period, [month]) | fixed-declining-balance depreciation | declining balance |
| DDB | DDB(cost, salvage, life, period, [factor]) | double-declining-balance depreciation | double declining balance |
| VDB | VDB(cost, salvage, life, start_period, end_period, [factor], [no_switch]) | variable declining balance depreciation | accelerated depreciation |
| AMORDEGRC | AMORDEGRC(cost, date_purchased, first_period, salvage, period, rate, [basis]) | French degressive depreciation | french depreciation |
| AMORLINC | AMORLINC(cost, date_purchased, first_period, salvage, period, rate, [basis]) | French linear depreciation | french linear depreciation |

## Securities and bonds

| ACCRINT | ACCRINT(issue, first_interest, settlement, rate, par, frequency, [basis], [calc_method]) | accrued interest of a security paying periodic interest | accrued interest bond |
| ACCRINTM | ACCRINTM(issue, settlement, rate, par, [basis]) | accrued interest of a security paying at maturity | accrued interest at maturity |
| COUPDAYBS | COUPDAYBS(settlement, maturity, frequency, [basis]) | days from the start of the coupon period to settlement | coupon days since last |
| COUPDAYS | COUPDAYS(settlement, maturity, frequency, [basis]) | days in the coupon period that contains settlement | days in coupon period |
| COUPDAYSNC | COUPDAYSNC(settlement, maturity, frequency, [basis]) | days from settlement to the next coupon | days to next coupon |
| COUPNCD | COUPNCD(settlement, maturity, frequency, [basis]) | the next coupon date after settlement | next coupon date |
| COUPNUM | COUPNUM(settlement, maturity, frequency, [basis]) | number of coupons between settlement and maturity | number of coupons |
| COUPPCD | COUPPCD(settlement, maturity, frequency, [basis]) | the previous coupon date before settlement | previous coupon date |
| DISC | DISC(settlement, maturity, pr, redemption, [basis]) | discount rate of a security | discount rate |
| DURATION | DURATION(settlement, maturity, coupon, yld, frequency, [basis]) | Macaulay duration of a bond | bond duration |
| MDURATION | MDURATION(settlement, maturity, coupon, yld, frequency, [basis]) | modified duration of a bond | modified duration |
| INTRATE | INTRATE(settlement, maturity, investment, redemption, [basis]) | interest rate of a fully invested security | interest rate of a security |
| ODDFPRICE | ODDFPRICE(settlement, maturity, issue, first_coupon, rate, yld, redemption, frequency, [basis]) | price of a security with an odd first period | odd first period price |
| ODDFYIELD | ODDFYIELD(settlement, maturity, issue, first_coupon, rate, pr, redemption, frequency, [basis]) | yield of a security with an odd first period | odd first period yield |
| ODDLPRICE | ODDLPRICE(settlement, maturity, last_interest, rate, yld, redemption, frequency, [basis]) | price of a security with an odd last period | odd last period price |
| ODDLYIELD | ODDLYIELD(settlement, maturity, last_interest, rate, pr, redemption, frequency, [basis]) | yield of a security with an odd last period | odd last period yield |
| PRICE | PRICE(settlement, maturity, rate, yld, redemption, frequency, [basis]) | price per 100 of a bond paying periodic interest | bond price |
| PRICEDISC | PRICEDISC(settlement, maturity, discount, redemption, [basis]) | price per 100 of a discounted security | discounted security price |
| PRICEMAT | PRICEMAT(settlement, maturity, issue, rate, yld, [basis]) | price per 100 of a security paying interest at maturity | price at maturity |
| RECEIVED | RECEIVED(settlement, maturity, investment, discount, [basis]) | amount received at maturity of a fully invested security | amount received at maturity |
| TBILLEQ | TBILLEQ(settlement, maturity, discount) | bond-equivalent yield of a treasury bill | treasury bill equivalent yield |
| TBILLPRICE | TBILLPRICE(settlement, maturity, discount) | price per 100 of a treasury bill | treasury bill price |
| TBILLYIELD | TBILLYIELD(settlement, maturity, pr) | yield of a treasury bill | treasury bill yield |
| YIELD | YIELD(settlement, maturity, rate, pr, redemption, frequency, [basis]) | yield of a bond paying periodic interest | bond yield |
| YIELDDISC | YIELDDISC(settlement, maturity, pr, redemption, [basis]) | yearly yield of a discounted security | discounted security yield |
| YIELDMAT | YIELDMAT(settlement, maturity, issue, rate, pr, [basis]) | yearly yield of a security paying interest at maturity | yield at maturity |

## Currency notation

| DOLLARDE | DOLLARDE(fractional_dollar, fraction) | price written as a fraction (1.02) turned into a decimal | fractional price to decimal |
| DOLLARFR | DOLLARFR(decimal_dollar, fraction) | decimal price turned into a fractional price | decimal price to fraction |
