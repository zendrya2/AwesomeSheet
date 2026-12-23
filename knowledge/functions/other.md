# Other

Web functions, the legacy names that older workbooks still use, and functions that need services AwesomeSheet does not have.

## Web

| ENCODEURL | ENCODEURL(text) | text made safe to put in a web address | url encode, percent encode |
| FILTERXML | FILTERXML(xml, xpath) | pick values out of XML text with an XPath query | read xml, parse xml |
| WEBSERVICE | WEBSERVICE(url) | download the text of a web address (NOT available here: the app works offline) | fetch a web page |

## Legacy names (still work; prefer the modern name)

| BETADIST | BETADIST(x, alpha, beta, [A], [B]) | older name of BETA.DIST (cumulative); use BETA.DIST | beta distribution old |
| BETAINV | BETAINV(probability, alpha, beta, [A], [B]) | older name of BETA.INV; use BETA.INV | inverse beta old |
| BINOMDIST | BINOMDIST(number_s, trials, probability_s, cumulative) | older name of BINOM.DIST; use BINOM.DIST | binomial old |
| CHIDIST | CHIDIST(x, deg_freedom) | older name of CHISQ.DIST.RT; use CHISQ.DIST.RT | chi square old |
| CHIINV | CHIINV(probability, deg_freedom) | older name of CHISQ.INV.RT; use CHISQ.INV.RT | inverse chi square old |
| CHITEST | CHITEST(actual_range, expected_range) | older name of CHISQ.TEST; use CHISQ.TEST | chi square test old |
| CONFIDENCE | CONFIDENCE(alpha, standard_dev, size) | older name of CONFIDENCE.NORM; use CONFIDENCE.NORM | confidence old |
| COVAR | COVAR(array1, array2) | older name of COVARIANCE.P; use COVARIANCE.P | covariance old |
| CRITBINOM | CRITBINOM(trials, probability_s, alpha) | older name of BINOM.INV; use BINOM.INV | critical binomial |
| EXPONDIST | EXPONDIST(x, lambda, cumulative) | older name of EXPON.DIST; use EXPON.DIST | exponential old |
| FDIST | FDIST(x, deg_freedom1, deg_freedom2) | older name of F.DIST.RT; use F.DIST.RT | f distribution old |
| FINV | FINV(probability, deg_freedom1, deg_freedom2) | older name of F.INV.RT; use F.INV.RT | inverse f old |
| FTEST | FTEST(array1, array2) | older name of F.TEST; use F.TEST | f test old |
| GAMMADIST | GAMMADIST(x, alpha, beta, cumulative) | older name of GAMMA.DIST; use GAMMA.DIST | gamma old |
| GAMMAINV | GAMMAINV(probability, alpha, beta) | older name of GAMMA.INV; use GAMMA.INV | inverse gamma old |
| HYPGEOMDIST | HYPGEOMDIST(sample_s, number_sample, population_s, number_pop) | older name of HYPGEOM.DIST; use HYPGEOM.DIST | hypergeometric old |
| LOGINV | LOGINV(probability, mean, standard_dev) | older name of LOGNORM.INV; use LOGNORM.INV | inverse lognormal old |
| LOGNORMDIST | LOGNORMDIST(x, mean, standard_dev) | older name of LOGNORM.DIST; use LOGNORM.DIST | lognormal old |
| MODE | MODE(number1, [number2], ...) | older name of MODE.SNGL, the most frequent number; use MODE.SNGL | most common number old |
| NEGBINOMDIST | NEGBINOMDIST(number_f, number_s, probability_s) | older name of NEGBINOM.DIST; use NEGBINOM.DIST | negative binomial old |
| NORMDIST | NORMDIST(x, mean, standard_dev, cumulative) | older name of NORM.DIST; use NORM.DIST | normal distribution old |
| NORMINV | NORMINV(probability, mean, standard_dev) | older name of NORM.INV; use NORM.INV | inverse normal old |
| NORMSDIST | NORMSDIST(z) | older name of NORM.S.DIST; use NORM.S.DIST | standard normal old |
| NORMSINV | NORMSINV(probability) | older name of NORM.S.INV; use NORM.S.INV | inverse standard normal old |
| PERCENTILE | PERCENTILE(array, k) | older name of PERCENTILE.INC; use PERCENTILE.INC | percentile old |
| PERCENTRANK | PERCENTRANK(array, x, [significance]) | older name of PERCENTRANK.INC; use PERCENTRANK.INC | percent rank old |
| POISSON | POISSON(x, mean, cumulative) | older name of POISSON.DIST; use POISSON.DIST | poisson old |
| QUARTILE | QUARTILE(array, quart) | older name of QUARTILE.INC; use QUARTILE.INC | quartile old |
| RANK | RANK(number, ref, [order]) | older name of RANK.EQ, the position of a value in a list; use RANK.EQ | rank old |
| STDEV | STDEV(number1, [number2], ...) | older name of STDEV.S, sample standard deviation; use STDEV.S | standard deviation old |
| STDEVP | STDEVP(number1, [number2], ...) | older name of STDEV.P, population standard deviation; use STDEV.P | population standard deviation old |
| TDIST | TDIST(x, deg_freedom, tails) | older name of T.DIST.2T / T.DIST.RT; use those | t distribution old |
| TINV | TINV(probability, deg_freedom) | older name of T.INV.2T; use T.INV.2T | inverse t old |
| TTEST | TTEST(array1, array2, tails, type) | older name of T.TEST; use T.TEST | t test old |
| VAR | VAR(number1, [number2], ...) | older name of VAR.S, sample variance; use VAR.S | variance old |
| VARP | VARP(number1, [number2], ...) | older name of VAR.P, population variance; use VAR.P | population variance old |
| WEIBULL | WEIBULL(x, alpha, beta, cumulative) | older name of WEIBULL.DIST; use WEIBULL.DIST | weibull old |
| ZTEST | ZTEST(array, x, [sigma]) | older name of Z.TEST; use Z.TEST | z test old |

## Cube (OLAP) - not available here

| CUBEKPIMEMBER | CUBEKPIMEMBER(connection, kpi_name, kpi_property, [caption]) | a key performance indicator from an OLAP cube (NOT available here) | cube kpi |
| CUBEMEMBER | CUBEMEMBER(connection, member_expression, [caption]) | a member from an OLAP cube (NOT available here) | cube member |
| CUBEMEMBERPROPERTY | CUBEMEMBERPROPERTY(connection, member_expression, property) | a property of a cube member (NOT available here) | cube member property |
| CUBERANKEDMEMBER | CUBERANKEDMEMBER(connection, set_expression, rank, [caption]) | the nth member of a cube set (NOT available here) | cube ranked member |
| CUBESET | CUBESET(connection, set_expression, [caption], [sort_order], [sort_by]) | a set of members from an OLAP cube (NOT available here) | cube set |
| CUBESETCOUNT | CUBESETCOUNT(set) | the number of items in a cube set (NOT available here) | cube set count |
| CUBEVALUE | CUBEVALUE(connection, member_expression1, ...) | an aggregated value from an OLAP cube (NOT available here) | cube value |

## Cloud data - not available here

| STOCKHISTORY | STOCKHISTORY(stock, start_date, [end_date], [interval], [headers], [properties]) | historical prices from an online service (NOT available here: the app works offline) | stock prices history |
| COPILOT | COPILOT(prompt_part1, [context1], ...) | an answer from Microsoft's online AI service (NOT available here) | ai formula in excel |
