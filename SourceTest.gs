function inspectRankingSource() {
  const ss = SpreadsheetApp.openById(APP.SOURCE_SPREADSHEET_ID);

  const report = {
    name: ss.getName(),
    sheets: ss.getSheets().map((sheet) => {
      const values = sheet.getDataRange().getDisplayValues();

      return {
        name: sheet.getName(),
        rows: values.length,
        columns: values[0]?.length || 0,
        headers: values[0] || [],
        sample: values.slice(1, 4),
      };
    }),
  };

  console.log(JSON.stringify(report, null, 2));
  return report;
}

function inspectMismatchRows() {
  const sheet = getRankingSourceSheet_();
  const display = sheet.getDataRange().getDisplayValues();
  const formulas = sheet.getDataRange().getFormulas();

  // Inspect rows 1, 2, 8 (اياد احمد شلبى), 10 (يوسف احمد عبده), and first 0-event mismatch
  const sampleRowIndices = [0, 1, 7, 9, 17];
  const rows = sampleRowIndices.map(function(idx) {
    return {
      rowNumber: idx + 1,
      display: display[idx] || [],
      formulas: formulas[idx] || [],
    };
  });

  // Find first row with 0 parsed events but non-zero officialAverage
  for (let i = 2; i < display.length; i++) {
    const r = display[i];
    const hasEventPts =
      normalizeNumber_(r[10]) !== null ||
      normalizeNumber_(r[12]) !== null ||
      normalizeNumber_(r[14]) !== null ||
      normalizeNumber_(r[16]) !== null;
    const avg = normalizeNumber_(r[7]);
    if (!hasEventPts && avg && avg > 0) {
      rows.push({
        rowNumber: i + 1,
        note: "FIRST_ZERO_EVENT_NONZERO_AVG",
        display: r,
        formulas: formulas[i] || [],
      });
      break;
    }
  }

  const out = {
    totalCols: display[0] ? display[0].length : 0,
    rows: rows,
  };
  console.log(JSON.stringify(out, null, 2));
  return out;
}
