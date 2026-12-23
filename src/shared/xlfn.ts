// Functions that Excel stores with an "_xlfn." prefix inside .xlsx files (everything added after Excel 2007).
// Without the prefix Excel shows #NAME? for them. Source: LibreOffice's OOXML function table
// (sc/source/filter/oox/formulabase.cxx, entries flagged MACROCALL_NEW, minus its own ORG.* extensions),
// plus Excel 2024-25 additions it predates. FILTER and SORT additionally carry "_xlws." (see ADR-0019).
export const XLFN_FUNCTIONS: ReadonlySet<string> = new Set(`
ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COPILOT COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DROP ENCODEURL ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FILTER FILTERXML FLOOR.MATH FLOOR.PRECISE FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS GROUPBY HSTACK HYPGEOM.DIST IFNA IFS IMAGE IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA ISOMITTED ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTOF PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI PIVOTBY POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ REDUCE REGEXEXTRACT REGEXREPLACE REGEXTEST RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SKEW.P SORT SORTBY STDEV.P STDEV.S STOCKHISTORY SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW TRIMRANGE UNICHAR UNICODE UNIQUE VALUETOTEXT VAR.P VAR.S VSTACK WEBSERVICE WEIBULL.DIST WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST
`.trim().split(/\s+/))

/** Functions stored as _xlfn._xlws.NAME. */
export const XLWS_FUNCTIONS: ReadonlySet<string> = new Set(['FILTER', 'SORT'])

const PREFIXES = /_xlfn\._xlws\.|_xlfn\.|_xlws\.|_xlpm\./gi

/** Runs `fn` on the parts of a formula that are not inside "string literals". */
function outsideStrings(formula: string, fn: (code: string) => string): string {
  return formula
    .split(/("(?:[^"]|"")*")/)
    .map((part) => (part.startsWith('"') ? part : fn(part)))
    .join('')
}

/** "=_xlfn.IFS(A1,1)" -> "=IFS(A1,1)": the form our engine understands. */
export function stripXlfnPrefixes(formula: string): string {
  return outsideStrings(formula, (code) => code.replace(PREFIXES, ''))
}

/** "=IFS(A1,1)" -> "=_xlfn.IFS(A1,1)": the form Excel requires inside the file. Idempotent. */
export function addXlfnPrefixes(formula: string): string {
  return outsideStrings(formula, (code) =>
    code.replace(/(?<![A-Za-z0-9_.])([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)*)\(/g, (m, name: string) => {
      const upper = name.toUpperCase()
      if (!XLFN_FUNCTIONS.has(upper)) return m
      return `${XLWS_FUNCTIONS.has(upper) ? '_xlfn._xlws.' : '_xlfn.'}${upper}(`
    }),
  )
}
