# Text

Taking text apart, searching and replacing, joining, cleaning and converting between text and numbers. Demo sheet: see [../README.md](../README.md). Examples with a quoted text in them work on their own.

## Take part of a text

### LEFT
- syntax: LEFT(text, [num_chars])
- use when: you want the first characters of a text (a prefix, a code, a first word when you know its length)
- ask: first characters, first 3 letters, start of the text, left part, first word, prefix, initials, characters from the left
- example: =LEFT(G2,4)
- example: =LEFT(G2,FIND(" ",G2)-1)
- notes: the second form returns everything before the first space (the first word)

### RIGHT
- syntax: RIGHT(text, [num_chars])
- use when: you want the last characters of a text (a suffix, a file extension, the last 4 digits)
- ask: last characters, last 4 digits, end of the text, right part, file extension, suffix, characters from the right
- example: =RIGHT(G2,3)
- example: =RIGHT(G2,LEN(G2)-FIND(" ",G2))
- notes: the second form returns everything after the first space

### MID
- syntax: MID(text, start_num, num_chars)
- use when: you want characters from the middle of a text, starting at a position
- ask: middle of the text, characters from position, extract from the middle, substring, 3 characters starting at 2, between
- example: =MID(G2,3,2)
- example: =MID(G2,FIND(" ",G2)+1,99)
- notes: start_num counts from 1; asking for more characters than exist is fine

### TEXTBEFORE
- syntax: TEXTBEFORE(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found])
- use when: you want the part of a text that comes before a delimiter (first name, user name before @)
- ask: text before, everything before the @, before the comma, first part, up to the dash, user name of an email
- example: =TEXTBEFORE("ann@example.com","@")
- example: =TEXTBEFORE(G2," ")
- notes: instance_num -1 searches from the end

### TEXTAFTER
- syntax: TEXTAFTER(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found])
- use when: you want the part of a text that comes after a delimiter (last name, domain after @)
- ask: text after, everything after the @, domain of an email, after the comma, last name, the part after the dash
- example: =TEXTAFTER("ann@example.com","@")
- example: =TEXTAFTER(G2," ")
- notes: instance_num -1 uses the last delimiter

### TEXTSPLIT
- syntax: TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty], [match_mode], [pad_with])
- use when: you want to split a text into several cells at a delimiter
- ask: split text, separate into columns, split by comma, break apart, split names, text to columns with a formula
- example: =TEXTSPLIT("a,b,c",",")
- example: =TEXTSPLIT(G2," ")
- notes: the result spills into the cells to the right; to split a whole column use Data > Text to Columns

## Find and replace

### FIND
- syntax: FIND(find_text, within_text, [start_num])
- use when: you want the position of a character or word inside a text (case sensitive)
- ask: position of, where is the space, find the @, index of, location of a character
- example: =FIND("@","ann@example.com")
- example: =FIND(" ",G2)
- notes: #VALUE! when not found (wrap in IFERROR); no wildcards
- instead: SEARCH when case should not matter or wildcards are needed

### SEARCH
- syntax: SEARCH(find_text, within_text, [start_num])
- use when: you want the position of a text inside another text, ignoring capital letters (wildcards allowed)
- ask: position of ignoring case, does it contain, find text anywhere, is the word in the cell, case insensitive find
- example: =SEARCH("corp",G2)
- example: =ISNUMBER(SEARCH("corp",G2))
- notes: ISNUMBER(SEARCH(...)) is the usual test for "contains"

### SUBSTITUTE
- syntax: SUBSTITUTE(text, old_text, new_text, [instance_num])
- use when: you want to replace some text with other text, or remove a character everywhere
- ask: replace, remove all spaces, change dashes to slashes, replace word, delete a character, swap text, strip characters
- example: =SUBSTITUTE(G2," ","")
- example: =SUBSTITUTE(G2,"Corp","Corporation")
- example: =LEN(G2)-LEN(SUBSTITUTE(G2,"a",""))
- notes: case sensitive; the last example counts how many times a letter occurs

### REPLACE
- syntax: REPLACE(old_text, start_num, num_chars, new_text)
- use when: you want to replace characters at a known position with other text
- ask: replace characters at a position, overwrite part of the text, change the first 3 characters, insert text
- example: =REPLACE(G2,1,4,"XXXX")
- notes: num_chars 0 inserts without removing anything

| FINDB | FINDB(find_text, within_text, [start_num]) | like FIND but counts bytes (double-byte languages) | find bytes |
| SEARCHB | SEARCHB(find_text, within_text, [start_num]) | like SEARCH but counts bytes | search bytes |
| REPLACEB | REPLACEB(old_text, start_byte, num_bytes, new_text) | like REPLACE but counts bytes | replace bytes |
| LEFTB | LEFTB(text, [num_bytes]) | like LEFT but counts bytes | left bytes |
| RIGHTB | RIGHTB(text, [num_bytes]) | like RIGHT but counts bytes | right bytes |
| MIDB | MIDB(text, start_num, num_bytes) | like MID but counts bytes | mid bytes |
| REGEXEXTRACT | REGEXEXTRACT(text, pattern, [return_mode], [case_sensitivity]) | extract text matching a pattern (regular expression) | regex, pattern match, extract numbers from text |
| REGEXREPLACE | REGEXREPLACE(text, pattern, replacement, [occurrence], [case_sensitivity]) | replace text matching a pattern | regex replace, remove digits |
| REGEXTEST | REGEXTEST(text, pattern, [case_sensitivity]) | TRUE when the text matches a pattern | regex test, matches pattern |

## Join and repeat

### CONCAT
- syntax: CONCAT(text1, [text2], ...)
- use when: you want to join texts or whole ranges into one text
- ask: join, combine, concatenate, put together, merge cells text, full name from first and last
- example: =CONCAT(C2," - ",G2)
- example: =CONCAT(A2:A4)
- notes: accepts ranges; add " " yourself between words

### CONCATENATE
- syntax: CONCATENATE(text1, [text2], ...)
- use when: you want to join texts (older function; single cells only)
- ask: concatenate, join two cells, combine first and last name
- example: =CONCATENATE(C2," ",G2)
- notes: the & operator does the same: =C2&" "&G2

### TEXTJOIN
- syntax: TEXTJOIN(delimiter, ignore_empty, text1, [text2], ...)
- use when: you want to join many cells with a separator between them, skipping empty ones
- ask: join with commas, list all the names in one cell, combine a range with a separator, comma separated list, merge the values
- example: =TEXTJOIN(", ",TRUE,G2:G13)
- example: =TEXTJOIN(", ",TRUE,IF(B2:B13="North",C2:C13,""))
- notes: the second example lists only matching rows (needs array evaluation; fine in current Excel)

### REPT
- syntax: REPT(text, number_times)
- use when: you want a text repeated several times (bars of stars, padding)
- ask: repeat text, make a bar, in-cell bar chart, repeat a character
- example: =REPT("*",D2/20)

| ARRAYTOTEXT | ARRAYTOTEXT(array, [format]) | turn a range or array into one text | range to text |
| VALUETOTEXT | VALUETOTEXT(value, [format]) | turn any value into text | value to text |

## Clean and change case

### TRIM
- syntax: TRIM(text)
- use when: you want to remove extra spaces at the start and end and double spaces inside a text
- ask: remove extra spaces, trim, clean spaces, remove leading and trailing spaces, tidy
- example: =TRIM(H2)
- notes: does not remove non-breaking spaces (SUBSTITUTE(x,CHAR(160)," ") first)

### CLEAN
- syntax: CLEAN(text)
- use when: you want to remove hidden control characters such as line breaks from imported text
- ask: remove line breaks, remove hidden characters, clean imported text, strip non-printing characters
- example: =CLEAN(H2)

### UPPER
- syntax: UPPER(text)
- use when: you want all letters in capitals
- ask: uppercase, capital letters, all caps, make it upper case
- example: =UPPER(C2)

### LOWER
- syntax: LOWER(text)
- use when: you want all letters in small letters
- ask: lowercase, small letters, make it lower case, all lower
- example: =LOWER(G2)

### PROPER
- syntax: PROPER(text)
- use when: you want each word to start with a capital letter
- ask: proper case, title case, capitalize each word, capitalise names, first letter capital
- example: =PROPER(G2)
- example: =UPPER(LEFT(G2,1))&LOWER(MID(G2,2,99))
- notes: the second example capitalises only the first letter of the whole text

## Measure and compare

### LEN
- syntax: LEN(text)
- use when: you want the number of characters in a text
- ask: length, how many characters, character count, how long is the text, count letters
- example: =LEN(G2)
- notes: spaces count; also useful to count a letter: LEN(x)-LEN(SUBSTITUTE(x,"a",""))

### EXACT
- syntax: EXACT(text1, text2)
- use when: you want to know whether two texts are identical, including capital letters
- ask: are they identical, exact match, same text, case sensitive compare
- example: =EXACT(C2,C3)
- notes: the = operator ignores capital letters, EXACT does not

| LENB | LENB(text) | length in bytes | length in bytes |
| CODE | CODE(text) | numeric code of the first character | character code, ascii code |
| CHAR | CHAR(number) | the character for a code number | character from code, line break with char 10 |
| UNICODE | UNICODE(text) | Unicode code point of the first character | unicode code |
| UNICHAR | UNICHAR(number) | the character for a Unicode code point | unicode character |

## Convert between text and numbers

### TEXT
- syntax: TEXT(value, format_text)
- use when: you want a number or date shown as text in a chosen format (month name, 2 decimals, percent, leading zeros)
- ask: format as text, month name, day of the week name, show as percent, leading zeros, format the date as, number as text
- example: =TEXT(F2,"mmmm yyyy")
- example: =TEXT(F2,"dddd")
- example: =TEXT(D2/100,"0.0%")
- example: =TEXT(A2,"00000")
- notes: the result is text, not a number; format codes: yyyy-mm-dd, mmm, mmmm, dddd, 0.00, #,##0, 0%

### VALUE
- syntax: VALUE(text)
- use when: you want a number that is stored as text turned into a real number
- ask: convert text to number, text to number, number stored as text, make it numeric, fix text numbers
- example: =VALUE("123")
- example: =VALUE(TRIM(" 42 "))

### NUMBERVALUE
- syntax: NUMBERVALUE(text, [decimal_separator], [group_separator])
- use when: you want to turn text with a specific decimal or thousands separator into a number
- ask: convert european number format, comma decimal to number, parse number with separators
- example: =NUMBERVALUE("1.234,5",",",".")

### DOLLAR
- syntax: DOLLAR(number, [decimals])
- use when: you want a number shown as text with a currency sign
- ask: format as currency text, dollar text, add a dollar sign
- example: =DOLLAR(D2*E2,2)

| FIXED | FIXED(number, [decimals], [no_commas]) | number rounded and shown as text with thousands separators | fixed decimals text |
| T | T(value) | the value if it is text, otherwise empty text | text only |
| ASC | ASC(text) | convert full-width characters to half-width (Japanese) | half width |
| DBCS | DBCS(text) | convert half-width characters to full-width (Japanese) | full width |
| BAHTTEXT | BAHTTEXT(number) | number written as Thai baht words | thai baht text |
| PHONETIC | PHONETIC(reference) | phonetic (furigana) text of a cell; returns the text itself here | furigana |
