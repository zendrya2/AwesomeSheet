import type { Sheet } from './sheet'

// Small demo sheet so people can try the assistant without importing a file.
export const SAMPLE: (string | number)[][] = [
  ['Order ID', 'Region', 'Product', 'Units', 'Unit Price', 'Rep'],
  [1001, 'North', 'Laptop', 5, 800, 'Alice Smith'],
  [1002, 'South', 'Phone', 12, 500, 'Bob Jones'],
  [1003, 'East', 'Tablet', 7, 350, 'Carol White'],
  [1004, 'West', 'Monitor', 3, 220, 'Dan Brown'],
  [1005, 'North', 'Phone', 9, 500, 'Alice Smith'],
  [1006, 'South', 'Laptop', 4, 800, 'Bob Jones'],
  [1007, 'East', 'Phone', 15, 500, 'Carol White'],
  [1008, 'West', 'Laptop', 2, 800, 'Dan Brown'],
  [1009, 'North', 'Tablet', 11, 350, 'Alice Smith'],
  [1010, 'South', 'Monitor', 6, 220, 'Bob Jones'],
  [1011, 'East', 'Laptop', 8, 800, 'Carol White'],
  [1012, 'West', 'Tablet', 10, 350, 'Dan Brown'],
]

// A second sheet (with a space in its name, so quoting is exercised) for cross-sheet requests.
export const SAMPLE_TARGETS: (string | number)[][] = [
  ['Region', 'Manager', 'Target'],
  ['North', 'Ann', 1000],
  ['South', 'Ben', 1500],
  ['East', 'Cy', 1200],
  ['West', 'Di', 900],
]
export const SAMPLE_TARGETS_NAME = 'Region Targets'

export function loadSample(sheet: Sheet, workbook?: { getSheetByName(name: string): Sheet | null; insertSheet(name?: string): Sheet }): void {
  sheet.getRange(0, 0, SAMPLE.length, SAMPLE[0].length).setValues(SAMPLE)
  if (workbook && !workbook.getSheetByName(SAMPLE_TARGETS_NAME)) {
    const t = workbook.insertSheet(SAMPLE_TARGETS_NAME)
    t.getRange(0, 0, SAMPLE_TARGETS.length, SAMPLE_TARGETS[0].length).setValues(SAMPLE_TARGETS)
    // insertSheet activates the new sheet; return to the sheet the user was on
    ;(workbook as unknown as { setActiveSheet(s: Sheet): unknown }).setActiveSheet(sheet)
  }
}
