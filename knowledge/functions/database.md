# Database

The D-functions work on a table with a header row. Arguments: database = the whole table including its header row, field = the column to use (its header text in quotes, or its number), criteria = a small range with the headers and the conditions. For most tasks SUMIFS, COUNTIFS, AVERAGEIFS, MAXIFS and MINIFS are simpler.

## Calculate on rows that match criteria

| DSUM | DSUM(database, field, criteria) | total of a column for the rows that match the criteria range | database sum, total with criteria range |
| DAVERAGE | DAVERAGE(database, field, criteria) | average of a column for the rows that match | database average |
| DCOUNT | DCOUNT(database, field, criteria) | count of numeric cells for the rows that match | database count numbers |
| DCOUNTA | DCOUNTA(database, field, criteria) | count of non-empty cells for the rows that match | database count |
| DGET | DGET(database, field, criteria) | the single value that matches (error if none or several) | database lookup, get one value |
| DMAX | DMAX(database, field, criteria) | largest value among the rows that match | database maximum |
| DMIN | DMIN(database, field, criteria) | smallest value among the rows that match | database minimum |
| DPRODUCT | DPRODUCT(database, field, criteria) | product of the values for the rows that match | database product |
| DSTDEV | DSTDEV(database, field, criteria) | sample standard deviation for the rows that match | database standard deviation |
| DSTDEVP | DSTDEVP(database, field, criteria) | population standard deviation for the rows that match | database population standard deviation |
| DVAR | DVAR(database, field, criteria) | sample variance for the rows that match | database variance |
| DVARP | DVARP(database, field, criteria) | population variance for the rows that match | database population variance |
