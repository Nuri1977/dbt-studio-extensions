'use strict';
// Code the Smartsheet config cannot say on its own.
//
// A sheet's columns differ from sheet to sheet, and each row holds its cells
// as a list of { columnId, value, displayValue }, with the column titles
// only in the sheet's own columns list (in the same answer, GET
// /sheets/{id}). cellValues and cellDisplayValues turn a row's cells into
// one object keyed by column title ({ "Task Name": "Plan", "Done": true }),
// so a row is readable without joining the columns table. Smartsheet keeps
// column titles unique within a sheet; a cell whose column is not in the
// list is keyed by its column ID.

const titlesOf = (columns) => {
  const out = new Map();
  for (const c of Array.isArray(columns) ? columns : []) if (c && c.id !== undefined && c.id !== null) out.set(String(c.id), c.title ?? String(c.id));
  return out;
};

const byTitle = (cells, columns, pick) => {
  if (!Array.isArray(cells)) return null;
  const titles = titlesOf(columns);
  const out = {};
  for (const cell of cells) {
    if (!cell || cell.columnId === undefined || cell.columnId === null) continue; // eslint-disable-line no-continue
    const key = titles.get(String(cell.columnId)) ?? String(cell.columnId);
    out[key] = pick(cell);
  }
  return out;
};

// The cells' values: numbers, booleans (checkboxes) and text as the API
// gives them; a cell without a value is null.
const cellValues = (cells, columns) => byTitle(cells, columns, (cell) => (cell.value === undefined ? null : cell.value));

// The cells as Smartsheet shows them (formatted numbers, dates, contact
// names); the value when there is no display value.
const cellDisplayValues = (cells, columns) => byTitle(cells, columns, (cell) => cell.displayValue ?? (cell.value === undefined ? null : cell.value));

module.exports = { cellValues, cellDisplayValues };
