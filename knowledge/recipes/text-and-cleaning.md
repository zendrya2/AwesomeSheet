# Recipes: text and cleaning

Taking text apart, joining it, and tidying imported data. Examples with quoted text work on their own. For whole columns the Data tab has Text to Columns, Remove Duplicates and Clean up, which change the cells directly.

### First word, last word, first and last name
- ask: first name, last name, first word, last word, split the full name, get the surname, text before the space, text after the space
- functions: LEFT, RIGHT, FIND, TEXTBEFORE, TEXTAFTER
- use when: a cell holds two words separated by a space and you want one of them
- example: =LEFT(G2,FIND(" ",G2)-1)
- example: =RIGHT(G2,LEN(G2)-FIND(" ",G2))
- example: =TEXTBEFORE(G2," ")
- example: =TEXTAFTER(G2," ")
- notes: for a whole column of names use Data > Text to Columns

### Text between two characters
- ask: text between, extract between brackets, between the dashes, part inside the parentheses, substring between two delimiters
- functions: MID, FIND, TEXTBEFORE, TEXTAFTER
- use when: you want what sits between two markers
- example: =MID("a(bc)d",FIND("(","a(bc)d")+1,FIND(")","a(bc)d")-FIND("(","a(bc)d")-1)
- example: =TEXTBEFORE(TEXTAFTER("a(bc)d","("),")")

### Email user name and domain
- ask: domain of an email, part after the @, user name of an email, text before the @, email provider
- functions: TEXTAFTER, TEXTBEFORE, MID, FIND
- use when: you want one side of an email address
- example: =TEXTAFTER("ann@example.com","@")
- example: =TEXTBEFORE("ann@example.com","@")
- example: =MID("ann@example.com",FIND("@","ann@example.com")+1,99)

### Initials
- ask: initials, first letters of the names, first letter of the first and last name
- functions: LEFT, FIND, MID, UPPER
- use when: you want the first letter of each word
- example: =UPPER(LEFT(G2,1))&UPPER(MID(G2,FIND(" ",G2)+1,1))

### Remove extra spaces and fix capitals
- ask: remove extra spaces, trim, clean the names, tidy text, proper case, capitalise names, leading and trailing spaces
- functions: TRIM, PROPER, CLEAN, UPPER, LOWER
- use when: imported text has stray spaces or inconsistent capitals
- example: =TRIM(H2)
- example: =PROPER(TRIM(G2))
- example: =UPPER(TRIM(C2))
- notes: Data > Clean up does this on the cells themselves

### Does a cell contain some text
- ask: contains, includes the word, is the word in the cell, check for text, starts with, ends with
- functions: ISNUMBER, SEARCH, LEFT, RIGHT
- use when: you want TRUE or FALSE for text inside a cell
- example: =ISNUMBER(SEARCH("corp",G2))
- example: =LEFT(G2,4)="Acme"
- example: =RIGHT(G2,4)="Corp"
- notes: SEARCH ignores capital letters, FIND does not

### Join cells with a separator
- ask: join, combine the columns, put the first and last name together, full name, merge text, comma separated list, concatenate with a dash
- functions: TEXTJOIN, CONCAT, CONCATENATE
- use when: you want one text made from several cells
- example: =C2&" - "&G2
- example: =TEXTJOIN(", ",TRUE,C2:C13)
- example: =TEXTJOIN(" ",TRUE,C2,G2)
- notes: & joins two items, TEXTJOIN joins a whole range with a separator

### Replace or remove characters
- ask: remove all spaces, replace dashes with slashes, delete a character, remove the dollar sign, swap one word for another, strip characters
- functions: SUBSTITUTE
- use when: you want to change or delete a specific piece of text everywhere in a cell
- example: =SUBSTITUTE(G2," ","")
- example: =SUBSTITUTE(G2,"Corp","Corporation")
- example: =SUBSTITUTE(SUBSTITUTE(G2," ",""),"-","")

### Count how often a character or word appears
- ask: how many times does the letter appear, count the commas in the cell, number of words, count occurrences in text
- functions: LEN, SUBSTITUTE
- use when: you want the number of occurrences inside ONE cell
- example: =LEN(G2)-LEN(SUBSTITUTE(G2,"a",""))
- example: =LEN(TRIM(G2))-LEN(SUBSTITUTE(TRIM(G2)," ",""))+1
- notes: the second form counts words

### Text length
- ask: how many characters, length of the text, character count, is it longer than 10 characters
- functions: LEN
- use when: you want the number of characters
- example: =LEN(G2)
- example: =IF(LEN(G2)>8,"Long","Short")

### Pad with zeros or format a number as text
- ask: leading zeros, pad with zeros, 5 digit code, zero filled, format the number with a fixed width, show as percent text
- functions: TEXT
- use when: you want a number shown with a fixed number of digits or in a text format
- example: =TEXT(A2,"00000")
- example: =TEXT(D2,"#,##0")
- example: =TEXT(D2/1000,"0.0%")

### Numbers stored as text
- ask: text to number, number stored as text, convert text to numbers, cannot add the numbers, left aligned numbers, make it numeric
- functions: VALUE, TRIM
- use when: numbers were imported as text and sums or sorting are wrong
- example: =VALUE(TRIM("  42 "))
- example: =VALUE(SUBSTITUTE("$1,234",",",""))
- notes: Data > Clean up > Convert text to numbers fixes the cells in place

### Split text into columns with a formula
- ask: split by comma, separate into columns, break the text apart, text to columns, split the list, put each part in its own cell
- functions: TEXTSPLIT
- use when: you want the parts of one cell in separate cells
- example: =TEXTSPLIT("a,b,c",",")
- example: =TEXTSPLIT(G2," ")
- notes: for a whole column use Data > Text to Columns; to take just one part use TEXTBEFORE or TEXTAFTER

## Checking and cleaning data

### Mark duplicates
- ask: is it a duplicate, find duplicates, flag repeated values, appears more than once
- functions: COUNTIF, IF
- use when: you want to flag values that occur more than once in a column
- example: =IF(COUNTIF($G$2:$G$13,G2)>1,"Duplicate","")
- notes: Data > Remove Duplicates deletes them instead

### Find missing values
- ask: missing, blank cells, empty entries, not filled in, which rows have no notes, flag empty
- functions: IF, ISBLANK, LEN, TRIM
- use when: you want a flag for empty cells
- example: =IF(ISBLANK(H2),"Missing","")
- example: =IF(LEN(TRIM(H2))=0,"Missing","")
- notes: the second form also catches cells that only hold spaces

### Hide errors
- ask: hide errors, replace the error with zero, avoid divide by zero, show blank instead of the error, if error then
- functions: IFERROR
- use when: a formula may fail and you want a clean fallback
- example: =IFERROR(D2/E2,0)
- example: =IFERROR(D2/E2,"")

### Outliers
- ask: outliers, unusual values, far from the average, more than 2 standard deviations, flag extreme values
- functions: ABS, AVERAGE, STDEV.S, IF
- use when: you want to flag values far from the average
- example: =IF(ABS(D2-AVERAGE($D$2:$D$13))>2*STDEV.S($D$2:$D$13),"Outlier","")

### Blank when the input is blank
- ask: leave empty if the cell is empty, show nothing when blank, only calculate if there is a value, skip empty rows
- functions: IF
- use when: you want a result only for rows that have data
- example: =IF(D2="","",D2*E2)
