/**
 * Database provisioning, non-destructive schema migrations, and health checks.
 */
const Migrations = {
  /**
   * Ensures a dedicated application database spreadsheet exists and is NOT the source sheet.
   */
  ensureDatabaseSpreadsheet: function(name) {
    const props = PropertiesService.getScriptProperties();
    const existingId = props.getProperty("DATABASE_SPREADSHEET_ID");
    if (existingId) {
      SecurityService.assertNotSourceSpreadsheet(existingId);
      try {
        const existingSs = SpreadsheetApp.openById(existingId);
        if (existingSs) return existingSs;
      } catch (err) {
        // Fall through to create a new database if the stored ID is inaccessible.
      }
    }

    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active && String(active.getId()) !== String(APP.SOURCE_SPREADSHEET_ID)) {
      props.setProperty("DATABASE_SPREADSHEET_ID", active.getId());
      return active;
    }

    const dbName = name || APP.NAME + " Database";
    const created = SpreadsheetApp.create(dbName);
    SecurityService.assertNotSourceSpreadsheet(created.getId());
    props.setProperty("DATABASE_SPREADSHEET_ID", created.getId());
    return created;
  },

  /**
   * Ensures a sheet matches SCHEMAS[sheetName], appending new columns non-destructively.
   */
  ensureSheetSchema: function(ss, sheetName) {
    SecurityService.assertNotSourceSpreadsheet(ss.getId());
    const headers = SCHEMAS[sheetName];
    if (!headers) throw new Error("Unknown schema: " + sheetName);

    let sheet = ss.getSheetByName(sheetName);
    let action = "VERIFIED";

    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      action = "CREATED";
    } else if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      action = "INITIALIZED";
    } else {
      const existingWidth = Math.max(sheet.getLastColumn(), headers.length);
      const existingHeaders = sheet
        .getRange(1, 1, 1, existingWidth)
        .getValues()[0]
        .map(function(h) {
          return String(h || "").trim();
        })
        .filter(function(h) {
          return h !== "";
        });

      const missingColumns = headers.filter(function(h) {
        return existingHeaders.indexOf(h) === -1;
      });

      const unexpectedExisting = existingHeaders.filter(function(h) {
        return headers.indexOf(h) === -1;
      });

      if (unexpectedExisting.length > 0) {
        throw new Error(
          'Incompatible schema in sheet "' +
            sheetName +
            '". Unexpected columns: ' +
            unexpectedExisting.join(", ") +
            ". No data was modified."
        );
      }

      if (missingColumns.length > 0) {
        // Non-destructive column append; preserves all existing rows.
        const startCol = existingHeaders.length + 1;
        sheet.getRange(1, startCol, 1, missingColumns.length).setValues([missingColumns]);
        action = "MIGRATED_COLUMNS_ADDED:" + missingColumns.join(",");
      }
    }

    sheet.setFrozenRows(1);
    const totalCols = Math.max(sheet.getLastColumn(), headers.length);
    sheet
      .getRange(1, 1, 1, totalCols)
      .setFontWeight("bold")
      .setBackground("#17365D")
      .setFontColor("#FFFFFF");

    return { sheetName: sheetName, action: action, columns: headers.length };
  },

  /**
   * Runs all database schema creation and versioned migrations safely inside LockService.
   */
  runAll: function(options) {
    options = options || {};
    const ss = this.ensureDatabaseSpreadsheet(options.databaseName);
    SecurityService.assertNotSourceSpreadsheet(ss.getId());

    return Database.withLock(function() {
      const schemaResults = Object.keys(SCHEMAS).map(function(sheetName) {
        return Migrations.ensureSheetSchema(ss, sheetName);
      });

      // Remove default Sheet1 created by SpreadsheetApp.create() if empty and unused.
      const defaultSheet = ss.getSheetByName("Sheet1");
      if (defaultSheet && ss.getSheets().length > 1 && defaultSheet.getLastRow() === 0) {
        ss.deleteSheet(defaultSheet);
      }

      Database.setSetting(
        "schema_version",
        String(APP.SCHEMA_VERSION),
        "Current ESLI database schema version"
      );
      Database.setSetting(
        "last_migration_at",
        new Date().toISOString(),
        "Timestamp of last schema migration"
      );

      auditLog_(
        "system",
        "MIGRATE",
        "Database",
        ss.getId(),
        "Schema v" + APP.SCHEMA_VERSION + " applied across " + schemaResults.length + " sheets"
      );

      return {
        ok: true,
        spreadsheetId: ss.getId(),
        spreadsheetUrl: ss.getUrl(),
        schemaVersion: APP.SCHEMA_VERSION,
        sheets: schemaResults,
      };
    });
  },

  /**
   * Verifies DB connectivity, schema alignment, read-only source access, and row counts.
   */
  healthCheck: function() {
    const report = {
      ok: true,
      checkedAt: new Date().toISOString(),
      databaseId: null,
      sourceSpreadsheetId: APP.SOURCE_SPREADSHEET_ID,
      sourceIsolationOk: false,
      sourceReadable: false,
      sourceRowCount: 0,
      schemaVersion: null,
      expectedSchemaVersion: APP.SCHEMA_VERSION,
      missingSheets: [],
      schemaErrors: [],
      tableCounts: {},
    };

    try {
      const ss = Database.spreadsheet();
      report.databaseId = ss.getId();
      SecurityService.assertNotSourceSpreadsheet(report.databaseId);
      report.sourceIsolationOk = true;

      Object.keys(SCHEMAS).forEach(function(sheetName) {
        const sheet = ss.getSheetByName(sheetName);
        if (!sheet) {
          report.missingSheets.push(sheetName);
          report.ok = false;
          return;
        }
        const expected = SCHEMAS[sheetName];
        const actual = sheet
          .getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1))
          .getValues()[0]
          .map(function(h) {
            return String(h || "").trim();
          })
          .filter(Boolean);
        const missingCols = expected.filter(function(col) {
          return actual.indexOf(col) === -1;
        });
        if (missingCols.length > 0) {
          report.schemaErrors.push(sheetName + ": missing " + missingCols.join(", "));
          report.ok = false;
        }
        report.tableCounts[sheetName] = Math.max(sheet.getLastRow() - 1, 0);
      });

      report.schemaVersion = Database.getSetting("schema_version", null);
    } catch (err) {
      report.ok = false;
      report.schemaErrors.push(err.message);
    }

    try {
      const sourceSheet = SpreadsheetApp.openById(APP.SOURCE_SPREADSHEET_ID).getSheetByName(
        APP.SOURCE_SHEET_NAME
      );
      if (sourceSheet) {
        report.sourceReadable = true;
        report.sourceRowCount = sourceSheet.getLastRow();
      } else {
        report.ok = false;
        report.schemaErrors.push("Source sheet '" + APP.SOURCE_SHEET_NAME + "' not found.");
      }
    } catch (err) {
      report.ok = false;
      report.schemaErrors.push("Source spreadsheet check failed: " + err.message);
    }

    return report;
  },
};
