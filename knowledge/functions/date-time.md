# Date & time

Today's date, building and taking apart dates, the time between dates and moving a date. A date is a number (days since 1900) shown with a date format. Demo sheet: see [../README.md](../README.md); column F holds real dates. Columns marked (date) in the sheet description hold real dates: compare them with DATE(year,month,day), never with text.

## Today and now

### TODAY
- syntax: TODAY()
- use when: you want today's date, for ages, days since, days until, overdue checks
- ask: today, current date, days since, days until, how old, age, overdue, is it past, how many days ago, up to today
- example: =TODAY()
- example: =TODAY()-F2
- example: =IF(F2<TODAY(),"Past","Upcoming")
- notes: changes every day; no arguments

### NOW
- syntax: NOW()
- use when: you want the current date and time together
- ask: now, current time, timestamp, date and time right now
- example: =NOW()
- notes: format the cell as a time to see the time part

## Build a date or time

### DATE
- syntax: DATE(year, month, day)
- use when: you want to build a date from a year, a month and a day, or compare a date column with a fixed date
- ask: date of, build a date, first of the month, last day of the year, after 1 february 2025, between two dates, on or after, before the date
- example: =DATE(2025,3,15)
- example: =DATE(YEAR(F2),MONTH(F2)+1,1)
- example: =DATE(YEAR(F2),12,31)
- notes: in criteria write ">="&DATE(2025,2,1); months over 12 roll into the next year, so DATE(2025,14,1) is 1 Feb 2026; never write dates as text in a comparison

### TIME
- syntax: TIME(hour, minute, second)
- use when: you want to build a time of day from hours, minutes and seconds
- ask: build a time, time of day, 2:30 pm as a time
- example: =TIME(14,30,0)

### DATEVALUE
- syntax: DATEVALUE(date_text)
- use when: you want a date stored as text turned into a real date
- ask: text to date, convert text date, date stored as text
- example: =DATEVALUE("2025-03-15")

| TIMEVALUE | TIMEVALUE(time_text) | a time stored as text turned into a real time | text to time |

## Take a date apart

### YEAR
- syntax: YEAR(serial_number)
- use when: you want the year of a date
- ask: year of, which year, extract the year, group by year, in 2025
- example: =YEAR(F2)
- example: =SUMPRODUCT((YEAR(F2:F13)=2025)*D2:D13)
- notes: the second example totals units in a year; SUMIFS with DATE ranges does the same

### MONTH
- syntax: MONTH(serial_number)
- use when: you want the month number (1 to 12) of a date
- ask: month of, which month, extract the month, group by month, per month
- example: =MONTH(F2)
- example: =SUMPRODUCT((MONTH(F2:F13)=3)*D2:D13)
- example: =TEXT(F2,"mmmm")
- notes: use TEXT(date,"mmmm") for the month name; quarter: ROUNDUP(MONTH(F2)/3,0)

### DAY
- syntax: DAY(serial_number)
- use when: you want the day of the month (1 to 31)
- ask: day of the month, which day, extract the day
- example: =DAY(F2)

### WEEKDAY
- syntax: WEEKDAY(serial_number, [return_type])
- use when: you want the day of the week as a number (type 2: Monday = 1 ... Sunday = 7)
- ask: day of the week, is it a weekend, which weekday, monday to friday, weekday number
- example: =WEEKDAY(F2,2)
- example: =IF(WEEKDAY(F2,2)>5,"Weekend","Weekday")
- example: =TEXT(F2,"dddd")
- notes: with the default type 1, Sunday is 1

### WEEKNUM
- syntax: WEEKNUM(serial_number, [return_type])
- use when: you want the week number of the year
- ask: week number, which week of the year, group by week
- example: =WEEKNUM(F2)

### HOUR
- syntax: HOUR(serial_number)
- use when: you want the hour (0 to 23) of a time
- ask: hour of, extract the hour
- example: =HOUR(NOW())

### MINUTE
- syntax: MINUTE(serial_number)
- use when: you want the minutes (0 to 59) of a time
- ask: minutes of, extract the minutes
- example: =MINUTE(NOW())

| SECOND | SECOND(serial_number) | the seconds (0 to 59) of a time | seconds of |
| ISOWEEKNUM | ISOWEEKNUM(date) | the ISO week number (weeks start on Monday) | iso week |

## Difference between dates

### DATEDIF
- syntax: DATEDIF(start_date, end_date, unit)
- use when: you want the complete years, months or days between two dates, such as an age or a length of service
- ask: age, how old, years between, months between, years of service, tenure, how long since, complete years, days between
- example: =DATEDIF(F2,TODAY(),"Y")
- example: =DATEDIF(F2,F13,"M")
- example: =DATEDIF(F2,F13,"D")
- notes: units "Y" years, "M" months, "D" days, "YM" months ignoring years, "MD" days ignoring months and years; the start date must not be after the end date

### DAYS
- syntax: DAYS(end_date, start_date)
- use when: you want the number of days between two dates
- ask: days between, how many days from, number of days until, days elapsed, difference in days
- example: =DAYS(F13,F2)
- example: =DAYS(TODAY(),F2)
- notes: the END date comes first; subtracting works too: =F13-F2

### NETWORKDAYS
- syntax: NETWORKDAYS(start_date, end_date, [holidays])
- use when: you want the number of working days (Monday to Friday) between two dates
- ask: working days, business days, workdays between, how many weekdays, excluding weekends, excluding holidays
- example: =NETWORKDAYS(F2,F13)
- example: =NETWORKDAYS(F2,F13,F5:F6)
- notes: holidays is an optional list of dates to skip

### YEARFRAC
- syntax: YEARFRAC(start_date, end_date, [basis])
- use when: you want the length between two dates as a fraction of a year (tenure, interest periods)
- ask: years between with decimals, fraction of a year, tenure in years, how many years including months, 2.5 years
- example: =YEARFRAC(F2,TODAY())
- example: =ROUND(YEARFRAC(F2,F13),1)

| DAYS360 | DAYS360(start_date, end_date, [method]) | days between dates on a 360-day year (30-day months) | 360 day year |
| NETWORKDAYS.INTL | NETWORKDAYS.INTL(start_date, end_date, [weekend], [holidays]) | working days with a custom weekend | business days custom weekend |

## Move a date

### EDATE
- syntax: EDATE(start_date, months)
- use when: you want the same day some months before or after a date
- ask: add months, 3 months later, 6 months from, one year after, renewal date, due date in 2 months, previous month
- example: =EDATE(F2,3)
- example: =EDATE(F2,-1)
- notes: 12 months = one year; the result is a number, format the cell as a date

### EOMONTH
- syntax: EOMONTH(start_date, months)
- use when: you want the last day of a month, now or some months away
- ask: end of the month, last day of the month, month end, first day of the month, start of next month
- example: =EOMONTH(F2,0)
- example: =EOMONTH(F2,-1)+1
- notes: the second example is the first day of the month

### WORKDAY
- syntax: WORKDAY(start_date, days, [holidays])
- use when: you want the date a number of working days before or after a date
- ask: due in 10 working days, add business days, deadline in workdays, next working day, skip weekends
- example: =WORKDAY(F2,10)
- example: =WORKDAY(F2,5,F5:F6)

| WORKDAY.INTL | WORKDAY.INTL(start_date, days, [weekend], [holidays]) | date after a number of working days with a custom weekend | workday custom weekend |
