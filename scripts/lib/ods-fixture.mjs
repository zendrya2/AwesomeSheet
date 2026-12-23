// A small OpenDocument spreadsheet written by hand in the layout LibreOffice produces, for the .ods reader tests.
import JSZip from 'jszip'

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0"'

const num = (d, min = d, grouping = false) => `<number:number number:decimal-places="${d}" number:min-decimal-places="${min}" number:min-integer-digits="1"${grouping ? ' number:grouping="true"' : ''}/>`
const cellStyle = (name, data) => `<style:style style:name="${name}" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="${data}"/>`

const AUTOMATIC = `
<style:style style:name="co1" style:family="table-column"><style:table-column-properties style:column-width="4cm"/></style:style>
<style:style style:name="co2" style:family="table-column"><style:table-column-properties style:column-width="2.258cm"/></style:style>
<style:style style:name="ro1" style:family="table-row"><style:table-row-properties style:row-height="1cm" style:use-optimal-row-height="false"/></style:style>
<style:style style:name="ro2" style:family="table-row"><style:table-row-properties style:row-height="0.45cm" style:use-optimal-row-height="true"/></style:style>
<style:style style:name="ce1" style:family="table-cell" style:parent-style-name="Heading"><style:table-cell-properties fo:background-color="#ffff00"/></style:style>
<number:number-style style:name="N4">${num(2, 2, true)}</number:number-style>
<number:date-style style:name="N5"><number:year number:style="long"/><number:text>-</number:text><number:month number:style="long"/><number:text>-</number:text><number:day number:style="long"/></number:date-style>
<number:percentage-style style:name="N6">${num(1)}<number:text>%</number:text></number:percentage-style>
<number:currency-style style:name="N7P0"><number:currency-symbol>$</number:currency-symbol>${num(2, 2, true)}</number:currency-style>
<number:currency-style style:name="N7"><style:text-properties fo:color="#ff0000"/><number:text>-</number:text><number:currency-symbol>$</number:currency-symbol>${num(2, 2, true)}<style:map style:condition="value()&gt;=0" style:apply-style-name="N7P0"/></number:currency-style>
<number:time-style style:name="N8"><number:hours number:style="long"/><number:text>:</number:text><number:minutes number:style="long"/></number:time-style>
${cellStyle('ce2', 'N4')}${cellStyle('ce3', 'N5')}${cellStyle('ce4', 'N6')}${cellStyle('ce5', 'N7')}${cellStyle('ce6', 'N8')}`

const s = (text, extra = '') => `<table:table-cell office:value-type="string"${extra}><text:p>${text}</text:p></table:table-cell>`
const n = (v, extra = '') => `<table:table-cell office:value-type="float" office:value="${v}"${extra}><text:p>${v}</text:p></table:table-cell>`
const REST = '<table:table-cell table:number-columns-repeated="1016"/>'
const row = (cells, extra = ' table:style-name="ro2"') => `<table:table-row${extra}>${cells}</table:table-row>`

const SALES = `
<table:table table:name="Sales">
<table:table-column table:style-name="co1" table:default-cell-style-name="Default"/>
<table:table-column table:style-name="co2" table:number-columns-repeated="1023" table:default-cell-style-name="Default"/>
${row(s('Item', ' table:style-name="ce1"') + s('Qty') + s('Total'), ' table:style-name="ro1"')}
${row([
  s('Pen'),
  n(3),
  '<table:table-cell table:style-name="ce2" table:formula="of:=[.B2]*1.5" office:value-type="float" office:value="4.5"><text:p>4.50</text:p></table:table-cell>',
  '<table:table-cell table:style-name="ce3" office:value-type="date" office:date-value="2024-01-05"><text:p>2024-01-05</text:p></table:table-cell>',
  '<table:table-cell table:style-name="ce4" office:value-type="percentage" office:value="0.125"><text:p>12.5%</text:p></table:table-cell>',
  '<table:table-cell table:style-name="ce5" office:value-type="currency" office:currency="USD" office:value="-1234.5"><text:p>-$1,234.50</text:p></table:table-cell>',
  '<table:table-cell table:style-name="ce6" office:value-type="time" office:time-value="PT14H30M00S"><text:p>14:30</text:p></table:table-cell>',
  '<table:table-cell office:value-type="boolean" office:boolean-value="true"><text:p>TRUE</text:p></table:table-cell>',
  REST,
].join(''))}
${row([
  '<table:table-cell office:value-type="string"><text:p>two<text:s text:c="2"/>spaces</text:p><text:p><text:span>second line</text:span></text:p></table:table-cell>',
  '<table:table-cell office:value-type="float" office:value="12"><office:annotation><dc:creator>A</dc:creator><text:p>check this</text:p></office:annotation><text:p>12</text:p></table:table-cell>',
  s('<text:a xlink:href="https://example.com/a?b=1&amp;c=2" xlink:type="simple">web</text:a>'),
  s('<text:a xlink:href="#$\'My sheet\'.B2" xlink:type="simple">more</text:a>'),
  '<table:table-cell table:formula="of:=ORG.OPENOFFICE.STYLE()" office:value-type="float" office:value="0"><text:p>0</text:p></table:table-cell>',
].join(''))}
${row(s('wide', ' table:number-columns-spanned="2" table:number-rows-spanned="1"') + '<table:covered-table-cell/>' + s('after'))}
<table:table-row-group>${row(n(1, ' table:number-columns-repeated="3"') + REST, ' table:style-name="ro2" table:number-rows-repeated="2"')}</table:table-row-group>
${row('<table:table-cell table:number-columns-repeated="1024"/>', ' table:style-name="ro2" table:number-rows-repeated="1048570"')}
<calcext:conditional-formats><calcext:conditional-format calcext:target-range-address="Sales.B2:Sales.B3"/></calcext:conditional-formats>
</table:table>
<table:table table:name="My sheet"><table:table-column table:number-columns-repeated="2"/>${row('<table:table-cell/>')}${row('<table:table-cell/>' + s('details'))}</table:table>
<table:named-expressions><table:named-range table:name="Quantities" table:base-cell-address="$Sales.$A$1" table:cell-range-address="$Sales.$B$2:.$B$3"/></table:named-expressions>`

const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NS} office:version="1.3"><office:automatic-styles>${AUTOMATIC}</office:automatic-styles><office:body><office:spreadsheet>${SALES}</office:spreadsheet></office:body></office:document-content>`
const styles = `<?xml version="1.0" encoding="UTF-8"?><office:document-styles ${NS}><office:styles><style:style style:name="Default" style:family="table-cell"><style:text-properties style:font-name="Liberation Sans" fo:font-size="10pt"/></style:style><style:style style:name="Heading" style:family="table-cell" style:parent-style-name="Default"><style:text-properties fo:font-weight="bold"/></style:style></office:styles></office:document-styles>`
const item = (name, value) => `<config:config-item config:name="${name}" config:type="short">${value}</config:config-item>`
const settings = `<?xml version="1.0" encoding="UTF-8"?><office:document-settings ${NS}><office:settings><config:config-item-set config:name="ooo:view-settings"><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry><config:config-item-map-named config:name="Tables"><config:config-item-map-entry config:name="Sales">${item('HorizontalSplitMode', 0)}${item('VerticalSplitMode', 2)}${item('VerticalSplitPosition', 1)}</config:config-item-map-entry></config:config-item-map-named></config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings></office:document-settings>`

export async function odsFixture() {
  const zip = new JSZip()
  zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet', { compression: 'STORE' })
  zip.file('content.xml', content)
  zip.file('styles.xml', styles)
  zip.file('settings.xml', settings)
  zip.file('META-INF/manifest.xml', '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>')
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
