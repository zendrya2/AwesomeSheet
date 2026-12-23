# Recipes: dates

Dates are numbers shown with a date format. Compare them with DATE(year,month,day), never with text. Demo sheet: see [../README.md](../README.md); column F holds real dates.

### Total or count between two dates
- ask: total between two dates, before the date, on or after, within a date range, total for a month, in a period
- functions: SUMIFS, COUNTIFS, DATE
- use when: you want to add or count rows whose date falls in a period
- example: =SUMIFS(D2:D13,F2:F13,">="&DATE(2025,2,1),F2:F13,"<"&DATE(2025,3,1))
- example: =COUNTIFS(F2:F13,">="&DATE(2025,2,1),F2:F13,"<="&DATE(2025,2,28))
- example: =SUMIFS(D2:D13,F2:F13,">"&DATE(2025,3,31))
- notes: use ">="&start and "<"&first day of the next month for a whole month; ">=" and "<=" with explicit end days also work

### Total or count for a month or a year
- ask: how many in january, total for the year, group by month
- functions: SUMPRODUCT, MONTH, YEAR, SUMIFS
- use when: you want everything for one calendar month or year, whatever the other dates
- example: =SUMPRODUCT((MONTH(F2:F13)=3)*D2:D13)
- example: =SUMPRODUCT((YEAR(F2:F13)=2025)*(MONTH(F2:F13)=3)*D2:D13)
- example: =SUMIFS(D2:D13,F2:F13,">="&DATE(2025,1,1),F2:F13,"<="&DATE(2025,12,31))

### Year to date and this month
- ask: year to date, ytd total, this year so far, total this month, so far this year
- functions: SUMIFS, DATE, TODAY, YEAR, EOMONTH
- use when: you want everything from the start of this year (or month) up to today
- example: =SUMIFS(D2:D13,F2:F13,">="&DATE(YEAR(TODAY()),1,1),F2:F13,"<="&TODAY())
- example: =SUMIFS(D2:D13,F2:F13,">="&(EOMONTH(TODAY(),-1)+1),F2:F13,"<="&EOMONTH(TODAY(),0))

### Age or length of service
- ask: age, how old, years of service, tenure, how long has she worked here, years since hire, years between two dates, complete years
- functions: DATEDIF, YEARFRAC, TODAY
- use when: you want whole years (or months) from a start date to today or to another date
- example: =DATEDIF(F2,TODAY(),"Y")
- example: =DATEDIF(F2,TODAY(),"M")
- example: =ROUND(YEARFRAC(F2,TODAY()),1)
- notes: DATEDIF units: "Y" years, "M" months, "D" days; YEARFRAC gives decimals (2.5 years)

### Days between two dates or until a deadline
- ask: days between, how many days until, days left, days overdue, how long ago, elapsed days
- functions: DAYS, TODAY
- use when: you want a number of days
- example: =DAYS(F13,F2)
- example: =F2-TODAY()
- example: =TODAY()-F2
- notes: DAYS(end,start) takes the end date first; plain subtraction gives the same

### Working days
- ask: working days between, business days, workdays until, excluding weekends, how many weekdays, delivery date in 5 business days
- functions: NETWORKDAYS, WORKDAY
- use when: weekends (and holidays) should not count
- example: =NETWORKDAYS(F2,F13)
- example: =WORKDAY(F2,10)
- example: =NETWORKDAYS(F2,F13,F5:F6)
- notes: the last argument is a list of holiday dates

### Month name, weekday name or quarter
- ask: month name, name of the month, day of the week, weekday name, which quarter, quarter of the year, format the date as
- functions: TEXT, MONTH, WEEKDAY, ROUNDUP
- use when: you want a label made from a date
- example: =TEXT(F2,"mmmm")
- example: =TEXT(F2,"dddd")
- example: ="Q"&ROUNDUP(MONTH(F2)/3,0)
- example: =TEXT(F2,"yyyy-mm")

### First or last day of a month
- ask: end of the month, last day of the month, first day of the month, start of next month, month end date
- functions: EOMONTH, DATE
- use when: you need a month boundary
- example: =EOMONTH(F2,0)
- example: =EOMONTH(F2,-1)+1
- example: =DATE(YEAR(F2),MONTH(F2),1)

### Add or subtract months, years or days
- ask: add 3 months, one year later, renewal date, date in 6 months, 30 days after, due date, previous month
- functions: EDATE, DATE
- use when: you want a date shifted by a period
- example: =EDATE(F2,3)
- example: =EDATE(F2,12)
- example: =F2+30

### Overdue, due soon or upcoming
- ask: is it overdue, past due, due within 7 days, upcoming, late, expired, is the date in the past
- functions: IF, TODAY
- use when: you want a flag based on how a date compares with today
- example: =IF(F2<TODAY(),"Overdue","OK")
- example: =IF(AND(F2>=TODAY(),F2<=TODAY()+7),"Due soon","")

### Weekend or weekday flag
- ask: is it a weekend, saturday or sunday, weekday or weekend
- functions: WEEKDAY, IF, SUMPRODUCT
- use when: you want to know whether a date is on a weekend
- example: =IF(WEEKDAY(F2,2)>5,"Weekend","Weekday")
- example: =SUMPRODUCT(--(WEEKDAY(F2:F13,2)>5))

### Text that looks like a date
- ask: convert text to a date, date stored as text, make the text a real date, dates are left aligned
- functions: DATEVALUE, DATE, VALUE
- use when: a date was imported as text and calculations fail
- example: =DATEVALUE("2025-03-15")
- example: =DATE(LEFT("2025-03-15",4),MID("2025-03-15",6,2),RIGHT("2025-03-15",2))
- notes: or use Data > Clean up > Convert text to numbers, which also turns ISO dates into real dates
