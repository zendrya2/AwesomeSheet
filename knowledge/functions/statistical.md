# Statistical

Averages, counting, ranking, spread, correlation and the probability distributions. Demo sheet: see [../README.md](../README.md).

## Averages

### AVERAGE
- syntax: AVERAGE(number1, [number2], ...)
- use when: you want the mean of numbers
- ask: average, mean, typical value, on average
- example: =AVERAGE(D2:D13)
- notes: ignores text and empty cells; zeros count
- instead: AVERAGEIF(S) for a conditional average, MEDIAN when a few extreme values distort the mean

### AVERAGEIF
- syntax: AVERAGEIF(range, criteria, [average_range])
- use when: you want the average of a column for the rows that meet ONE condition
- ask: average where, average if, average for one group, average where another column equals
- example: =AVERAGEIF(B2:B13,"North",D2:D13)
- example: =AVERAGEIF(D2:D13,">100")
- notes: the test range comes first and the range to average last; #DIV/0! when nothing matches (wrap in IFERROR)

### AVERAGEIFS
- syntax: AVERAGEIFS(average_range, criteria_range1, criteria1, [criteria_range2, criteria2], ...)
- use when: you want the average of a column for rows that meet several conditions at once
- ask: average where both, average with several conditions, mean between two dates
- example: =AVERAGEIFS(D2:D13,B2:B13,"North",C2:C13,"Pen")
- notes: the range to average comes first (the opposite of AVERAGEIF)

### MEDIAN
- syntax: MEDIAN(number1, [number2], ...)
- use when: you want the middle value of a list
- ask: median, middle value, typical value ignoring extremes, 50th percentile
- example: =MEDIAN(D2:D13)

### MODE.SNGL
- syntax: MODE.SNGL(number1, [number2], ...)
- use when: you want the value that occurs most often in a list of numbers
- ask: most common number, most frequent value, mode, which number appears most
- example: =MODE.SNGL(E2:E13)
- notes: for the most common TEXT use INDEX/MATCH with MAX of COUNTIF

| AVERAGEA | AVERAGEA(value1, [value2], ...) | average that counts text as 0 and TRUE as 1 | average including text |
| MODE.MULT | MODE.MULT(number1, [number2], ...) | all values that occur most often (returns a list) | several modes |
| GEOMEAN | GEOMEAN(number1, [number2], ...) | geometric mean (average growth factor) | geometric mean, average growth rate |
| HARMEAN | HARMEAN(number1, [number2], ...) | harmonic mean (average of rates) | harmonic mean, average speed |
| TRIMMEAN | TRIMMEAN(array, percent) | mean after cutting off a share of the extreme values | trimmed mean, average without outliers |

## Counting

### COUNT
- syntax: COUNT(value1, [value2], ...)
- use when: you want to count the cells that contain NUMBERS (dates count too)
- ask: how many numbers, count the numbers, count numeric cells, number of entries that are numbers
- example: =COUNT(D2:D13)
- instead: COUNTA to count anything that is not empty

### COUNTA
- syntax: COUNTA(value1, [value2], ...)
- use when: you want to count the cells that are not empty (text, numbers, anything)
- ask: how many entries, count non-empty cells, how many rows have data, number of filled cells, count the names
- example: =COUNTA(C2:C13)
- notes: a cell holding "" from a formula still counts

### COUNTBLANK
- syntax: COUNTBLANK(range)
- use when: you want to count the empty cells in a range
- ask: how many blanks, count empty cells, missing values, how many are empty
- example: =COUNTBLANK(H2:H13)

### COUNTIF
- syntax: COUNTIF(range, criteria)
- use when: you want to count the cells that meet ONE condition (equal to a value, over a number, containing text)
- ask: how many, count where, count the cells equal to, count containing, how many times does it appear, count of, how many are equal to, how many are greater than, number of rows where
- example: =COUNTIF(B2:B13,"North")
- example: =COUNTIF(D2:D13,">100")
- example: =COUNTIF(G2:G13,"*Corp*")
- notes: operators go inside quotes; use "<>" for not equal; * and ? are wildcards; it counts cells, not units: to total a quantity use SUMIFS; for one specific row use a lookup
- instead: COUNTIFS for two or more conditions

### COUNTIFS
- syntax: COUNTIFS(criteria_range1, criteria1, [criteria_range2, criteria2], ...)
- use when: you want to count the rows that meet several conditions at the same time
- ask: how many rows where both, count with two conditions, count between two dates, count with more than one condition, count where one column is over a number and another equals a value, count the rows that match both, how many rows match all of these
- example: =COUNTIFS(B2:B13,"North",C2:C13,"Pen")
- example: =COUNTIFS(F2:F13,">="&DATE(2025,1,1),F2:F13,"<"&DATE(2025,2,1))
- notes: all ranges must have the same size; dates must be compared with DATE()

| FREQUENCY | FREQUENCY(data_array, bins_array) | how many values fall into each bin (returns a list) | histogram, frequency distribution, count by range |
| PERMUT | PERMUT(number, number_chosen) | number of ordered arrangements | permutations |
| PERMUTATIONA | PERMUTATIONA(number, number_chosen) | number of arrangements with repetition | permutations with repetition |

## Minimum, maximum and ranking

### MAX
- syntax: MAX(number1, [number2], ...)
- use when: you want the largest number
- ask: highest, largest, biggest, maximum, top value, most expensive, latest date
- example: =MAX(D2:D13)
- notes: for the NAME of the row with the largest value use INDEX with MATCH
- instead: MAXIFS for a conditional maximum

### MIN
- syntax: MIN(number1, [number2], ...)
- use when: you want the smallest number
- ask: lowest, smallest, minimum, cheapest, earliest date, least
- example: =MIN(D2:D13)

### MAXIFS
- syntax: MAXIFS(max_range, criteria_range1, criteria1, [criteria_range2, criteria2], ...)
- use when: you want the largest value among the rows that meet conditions
- ask: maximum where, max if
- example: =MAXIFS(D2:D13,B2:B13,"North")

### MINIFS
- syntax: MINIFS(min_range, criteria_range1, criteria1, [criteria_range2, criteria2], ...)
- use when: you want the smallest value among the rows that meet conditions
- ask: minimum where, min if
- example: =MINIFS(D2:D13,B2:B13,"North")

### LARGE
- syntax: LARGE(array, k)
- use when: you want the 1st, 2nd, 3rd ... largest value
- ask: second largest, third highest, top 3, nth largest, runner up, top five values
- example: =LARGE(D2:D13,2)
- example: =SUM(LARGE(D2:D13,{1,2,3}))
- notes: the sum of the top 3 is SUM(LARGE(range,{1,2,3}))

### SMALL
- syntax: SMALL(array, k)
- use when: you want the 1st, 2nd, 3rd ... smallest value
- ask: second smallest, third lowest, bottom 3, nth smallest, lowest five
- example: =SMALL(D2:D13,2)

### RANK.EQ
- syntax: RANK.EQ(number, ref, [order])
- use when: you want the position of a value within a list (1 = largest)
- ask: rank, position, what place, ranking, where does it stand
- example: =RANK.EQ(D2,$D$2:$D$13,0)
- example: =RANK.EQ(D2,$D$2:$D$13,1)
- notes: order 0 (default) ranks the largest as 1, order 1 ranks the smallest as 1; lock the range with $; ties share a rank
- instead: RANK.AVG to average tied ranks

### PERCENTILE.INC
- syntax: PERCENTILE.INC(array, k)
- use when: you want the value below which a share k (0 to 1) of the data falls
- ask: percentile, 90th percentile, top 10 percent cut off, 75th percentile
- example: =PERCENTILE.INC(D2:D13,0.9)

### QUARTILE.INC
- syntax: QUARTILE.INC(array, quart)
- use when: you want the quartile values of a list (0 = min, 1 = Q1, 2 = median, 3 = Q3, 4 = max)
- ask: quartile, first quartile, upper quartile, Q1, Q3, interquartile
- example: =QUARTILE.INC(D2:D13,1)

### PERCENTRANK.INC
- syntax: PERCENTRANK.INC(array, x, [significance])
- use when: you want the relative standing of a value as a share between 0 and 1
- ask: percent rank, what percentile is this value, relative position, how many percent are below
- example: =PERCENTRANK.INC($D$2:$D$13,D2)

| MAXA | MAXA(value1, [value2], ...) | largest value, counting text as 0 and TRUE as 1 | maximum including text |
| MINA | MINA(value1, [value2], ...) | smallest value, counting text as 0 and TRUE as 1 | minimum including text |
| RANK.AVG | RANK.AVG(number, ref, [order]) | rank where ties get the average rank | rank with average for ties |
| PERCENTILE.EXC | PERCENTILE.EXC(array, k) | percentile excluding the end points | percentile exclusive |
| QUARTILE.EXC | QUARTILE.EXC(array, quart) | quartile excluding the end points | quartile exclusive |
| PERCENTRANK.EXC | PERCENTRANK.EXC(array, x, [significance]) | percent rank excluding the end points | percent rank exclusive |

## Spread and shape

### STDEV.S
- syntax: STDEV.S(number1, [number2], ...)
- use when: you want the standard deviation of a SAMPLE (most data sets)
- ask: standard deviation, how spread out, volatility, variability, stdev, sample standard deviation
- example: =STDEV.S(D2:D13)
- instead: STDEV.P when the data is the whole population

### STDEV.P
- syntax: STDEV.P(number1, [number2], ...)
- use when: you want the standard deviation of a whole POPULATION
- ask: population standard deviation, standard deviation of the whole group
- example: =STDEV.P(D2:D13)

### VAR.S
- syntax: VAR.S(number1, [number2], ...)
- use when: you want the variance of a sample
- ask: variance, sample variance, spread squared
- example: =VAR.S(D2:D13)

### VAR.P
- syntax: VAR.P(number1, [number2], ...)
- use when: you want the variance of a whole population
- ask: population variance
- example: =VAR.P(D2:D13)

| STDEVA | STDEVA(value1, [value2], ...) | sample standard deviation counting text as 0 | standard deviation including text |
| STDEVPA | STDEVPA(value1, [value2], ...) | population standard deviation counting text as 0 | population standard deviation including text |
| VARA | VARA(value1, [value2], ...) | sample variance counting text as 0 | variance including text |
| VARPA | VARPA(value1, [value2], ...) | population variance counting text as 0 | population variance including text |
| AVEDEV | AVEDEV(number1, [number2], ...) | average absolute distance from the mean | mean absolute deviation |
| DEVSQ | DEVSQ(number1, [number2], ...) | sum of squared distances from the mean | sum of squared deviations |
| KURT | KURT(number1, [number2], ...) | kurtosis (peakedness) of a sample | kurtosis |
| SKEW | SKEW(number1, [number2], ...) | skewness (asymmetry) of a sample | skewness |
| SKEW.P | SKEW.P(number1, [number2], ...) | skewness of a population | population skewness |
| STANDARDIZE | STANDARDIZE(x, mean, standard_dev) | z-score of a value | z score, standardize, normalize |

## Correlation and forecasting

### CORREL
- syntax: CORREL(array1, array2)
- use when: you want to know how strongly two columns move together (-1 to 1)
- ask: correlation, relationship between, do they move together
- example: =CORREL(D2:D13,E2:E13)

### SLOPE
- syntax: SLOPE(known_y's, known_x's)
- use when: you want the slope of the straight line that best fits the data
- ask: slope, trend line slope, rate of change, gradient, how much y changes per x
- example: =SLOPE(D2:D13,A2:A13)
- notes: y values first, x values second

### INTERCEPT
- syntax: INTERCEPT(known_y's, known_x's)
- use when: you want the point where the best-fit line crosses the y axis
- ask: intercept, y intercept, starting value of the trend line
- example: =INTERCEPT(D2:D13,A2:A13)

### RSQ
- syntax: RSQ(known_y's, known_x's)
- use when: you want R squared, how well a straight line fits the data
- ask: r squared, goodness of fit, how well does the line fit, coefficient of determination
- example: =RSQ(D2:D13,A2:A13)

### FORECAST.LINEAR
- syntax: FORECAST.LINEAR(x, known_y's, known_x's)
- use when: you want to predict a value from a straight-line trend of existing data
- ask: forecast, predict, estimate the next value, projection, what will it be for x, extrapolate
- example: =FORECAST.LINEAR(1013,D2:D13,A2:A13)
- notes: FORECAST is the older name with the same arguments

### FORECAST
- syntax: FORECAST(x, known_y's, known_x's)
- use when: you want to predict a value from a straight-line trend (older name of FORECAST.LINEAR)
- ask: forecast, predict, estimate, projection
- example: =FORECAST(1013,D2:D13,A2:A13)

### TREND
- syntax: TREND(known_y's, [known_x's], [new_x's], [const])
- use when: you want the values along a straight-line trend for existing or new x values
- ask: trend line, linear trend, fitted values, project the trend
- example: =TREND(D2:D13,A2:A13,1013)

| PEARSON | PEARSON(array1, array2) | Pearson correlation coefficient | pearson correlation |
| STEYX | STEYX(known_y's, known_x's) | standard error of the predicted y in a regression | standard error of regression |
| COVARIANCE.P | COVARIANCE.P(array1, array2) | covariance of two populations | population covariance |
| COVARIANCE.S | COVARIANCE.S(array1, array2) | covariance of two samples | sample covariance |
| GROWTH | GROWTH(known_y's, [known_x's], [new_x's], [const]) | values along an exponential growth curve | exponential trend, growth curve |
| LINEST | LINEST(known_y's, [known_x's], [const], [stats]) | statistics of the best-fit straight line (returns a block) | regression, linear regression statistics |
| LOGEST | LOGEST(known_y's, [known_x's], [const], [stats]) | statistics of the best-fit exponential curve | exponential regression |
| FISHER | FISHER(x) | Fisher transformation | fisher transform |
| FISHERINV | FISHERINV(y) | inverse Fisher transformation | inverse fisher |
| FORECAST.ETS | FORECAST.ETS(target_date, values, timeline, [seasonality], [data_completion], [aggregation]) | forecast with exponential smoothing (NOT available here: use FORECAST.LINEAR or TREND) | seasonal forecast, exponential smoothing |
| FORECAST.ETS.CONFINT | FORECAST.ETS.CONFINT(target_date, values, timeline, [confidence_level], [seasonality], [data_completion], [aggregation]) | confidence interval of an ETS forecast (NOT available here) | forecast confidence interval |
| FORECAST.ETS.SEASONALITY | FORECAST.ETS.SEASONALITY(values, timeline, [data_completion], [aggregation]) | length of the seasonal pattern found by ETS (NOT available here) | detect seasonality |
| FORECAST.ETS.STAT | FORECAST.ETS.STAT(values, timeline, statistic_type, [seasonality], [data_completion], [aggregation]) | statistics of an ETS forecast (NOT available here) | forecast statistics |

## Probability distributions

| BETA.DIST | BETA.DIST(x, alpha, beta, cumulative, [A], [B]) | beta distribution | beta distribution |
| BETA.INV | BETA.INV(probability, alpha, beta, [A], [B]) | inverse of the beta distribution | inverse beta |
| BINOM.DIST | BINOM.DIST(number_s, trials, probability_s, cumulative) | binomial distribution probability | binomial probability, chance of k successes |
| BINOM.DIST.RANGE | BINOM.DIST.RANGE(trials, probability_s, number_s, [number_s2]) | probability of a range of successes | binomial range probability |
| BINOM.INV | BINOM.INV(trials, probability_s, alpha) | smallest number of successes reaching a probability | inverse binomial |
| CHISQ.DIST | CHISQ.DIST(x, deg_freedom, cumulative) | chi-squared distribution (left tail) | chi square distribution |
| CHISQ.DIST.RT | CHISQ.DIST.RT(x, deg_freedom) | chi-squared right-tail probability | chi square p value |
| CHISQ.INV | CHISQ.INV(probability, deg_freedom) | inverse of the chi-squared left-tail distribution | inverse chi square |
| CHISQ.INV.RT | CHISQ.INV.RT(probability, deg_freedom) | inverse of the chi-squared right-tail distribution | inverse chi square right tail |
| EXPON.DIST | EXPON.DIST(x, lambda, cumulative) | exponential distribution | exponential distribution, waiting time |
| F.DIST | F.DIST(x, deg_freedom1, deg_freedom2, cumulative) | F distribution (left tail) | f distribution |
| F.DIST.RT | F.DIST.RT(x, deg_freedom1, deg_freedom2) | F distribution right tail | f distribution right tail |
| F.INV | F.INV(probability, deg_freedom1, deg_freedom2) | inverse of the F distribution | inverse f |
| F.INV.RT | F.INV.RT(probability, deg_freedom1, deg_freedom2) | inverse of the F right-tail distribution | inverse f right tail |
| GAMMA | GAMMA(number) | gamma function value | gamma function |
| GAMMA.DIST | GAMMA.DIST(x, alpha, beta, cumulative) | gamma distribution | gamma distribution |
| GAMMA.INV | GAMMA.INV(probability, alpha, beta) | inverse of the gamma distribution | inverse gamma |
| GAMMALN | GAMMALN(x) | natural log of the gamma function | log gamma |
| GAMMALN.PRECISE | GAMMALN.PRECISE(x) | natural log of the gamma function (precise) | log gamma precise |
| GAUSS | GAUSS(z) | probability that a standard normal value lies between the mean and z | gauss |
| HYPGEOM.DIST | HYPGEOM.DIST(sample_s, number_sample, population_s, number_pop, cumulative) | hypergeometric distribution | hypergeometric |
| LOGNORM.DIST | LOGNORM.DIST(x, mean, standard_dev, cumulative) | lognormal distribution | lognormal distribution |
| LOGNORM.INV | LOGNORM.INV(probability, mean, standard_dev) | inverse of the lognormal distribution | inverse lognormal |
| NEGBINOM.DIST | NEGBINOM.DIST(number_f, number_s, probability_s, cumulative) | negative binomial distribution | negative binomial |
| NORM.DIST | NORM.DIST(x, mean, standard_dev, cumulative) | normal distribution | normal distribution, bell curve probability |
| NORM.INV | NORM.INV(probability, mean, standard_dev) | inverse of the normal distribution | inverse normal, value for a percentile |
| NORM.S.DIST | NORM.S.DIST(z, cumulative) | standard normal distribution | standard normal, z table |
| NORM.S.INV | NORM.S.INV(probability) | inverse of the standard normal distribution | inverse standard normal, z for probability |
| PHI | PHI(x) | density of the standard normal distribution | standard normal density |
| POISSON.DIST | POISSON.DIST(x, mean, cumulative) | Poisson distribution | poisson, events per period |
| PROB | PROB(x_range, prob_range, lower_limit, [upper_limit]) | probability that values lie between limits | probability of a range |
| T.DIST | T.DIST(x, deg_freedom, cumulative) | Student t distribution (left tail) | t distribution |
| T.DIST.2T | T.DIST.2T(x, deg_freedom) | two-tailed Student t probability | two tailed t |
| T.DIST.RT | T.DIST.RT(x, deg_freedom) | right-tail Student t probability | right tailed t |
| T.INV | T.INV(probability, deg_freedom) | inverse of the Student t distribution | inverse t |
| T.INV.2T | T.INV.2T(probability, deg_freedom) | two-tailed inverse of the Student t distribution | inverse t two tailed, critical t value |
| WEIBULL.DIST | WEIBULL.DIST(x, alpha, beta, cumulative) | Weibull distribution | weibull |

## Hypothesis tests and confidence

| CHISQ.TEST | CHISQ.TEST(actual_range, expected_range) | chi-squared test p-value | chi square test |
| F.TEST | F.TEST(array1, array2) | F-test p-value for two variances | f test, compare variances |
| T.TEST | T.TEST(array1, array2, tails, type) | t-test p-value for two samples | t test, compare two means |
| Z.TEST | Z.TEST(array, x, [sigma]) | z-test p-value | z test |
| CONFIDENCE.NORM | CONFIDENCE.NORM(alpha, standard_dev, size) | margin of error using the normal distribution | confidence interval, margin of error |
| CONFIDENCE.T | CONFIDENCE.T(alpha, standard_dev, size) | margin of error using the t distribution | confidence interval small sample |
