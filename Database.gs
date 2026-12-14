/**
 * Dedicated application spreadsheet database access layer with batch I/O,
 * LockService concurrency control, CacheService support, and read-only source guard.
 */
const Database = {
  spreadsheet: function() {
    const id = PropertiesService.getScriptProperties().getProperty("DATABASE_SPREADSHEET_ID");
    if (id) {
      SecurityService.assertNotSourceSpreadsheet(id);
      return SpreadsheetApp.openById(id);
    }
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (!active) {
      throw new Error("Database is not initialized. Run setupProject() first.");
    }
    SecurityService.assertNotSourceSpreadsheet(active.getId());
    return active;
  },

  _lockDepth: 0,

  sheet: function(name) {
    if (!name) {
      const known =
        typeof APP !== "undefined" && APP.SHEETS ? Object.keys(APP.SHEETS).join(",") : "none";
      throw new Error(
        "Database.sheet called with empty/undefined name. Check Config.gs APP.SHEETS (keys=" +
          known +
          ") and run clasp push --force."
      );
    }
    const ss = this.spreadsheet();
    SecurityService.assertNotSourceSpreadsheet(ss.getId());
    const sheet = ss.getSheetByName(name);
    if (!sheet) {
      throw new Error("Missing sheet: " + name + ". Run setupProject() or Migrations.runAll().");
    }
    return sheet;
  },

  withLock: function(fn) {
    if (typeof LockService === "undefined" || !LockService.getScriptLock) {
      return fn();
    }
    if (this._lockDepth > 0) {
      return fn();
    }
    const lock = LockService.getScriptLock();
    const timeout = (typeof APP !== "undefined" && APP.LOCK_TIMEOUT_MS) || 30000;
    lock.waitLock(timeout);
    this._lockDepth++;
    try {
      return fn();
    } finally {
      this._lockDepth = Math.max(0, this._lockDepth - 1);
      if (this._lockDepth === 0) {
        lock.releaseLock();
      }
    }
  },

  cacheKey_: function(key) {
    return "ESLI_V" + APP.SCHEMA_VERSION + "_" + String(key);
  },

  cacheGet: function(key) {
    try {
      if (typeof CacheService === "undefined" || !CacheService.getScriptCache) return null;
      const raw = CacheService.getScriptCache().get(this.cacheKey_(key));
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (err) {
      return null;
    }
  },

  cachePut: function(key, value, ttlSeconds) {
    try {
      if (typeof CacheService === "undefined" || !CacheService.getScriptCache) return;
      const serialized = JSON.stringify(value);
      // Apps Script CacheService enforces a 100 KB per-entry limit.
      if (serialized.length > 95000) return;
      const ttl = ttlSeconds || APP.CACHE_TTL_SECONDS || 300;
      CacheService.getScriptCache().put(this.cacheKey_(key), serialized, ttl);
    } catch (err) {
      // Cache failures must never break business logic.
    }
  },

  cacheRemove: function(key) {
    try {
      if (typeof CacheService === "undefined" || !CacheService.getScriptCache) return;
      CacheService.getScriptCache().remove(this.cacheKey_(key));
    } catch (err) {
      // Ignore cache removal errors.
    }
  },

  records: function(name, options) {
    options = options || {};
    const cacheKey = "TABLE_" + name;
    if (options.useCache) {
      const cached = this.cacheGet(cacheKey);
      if (cached) return cached;
    }

    const sheet = this.sheet(name);
    const values = sheet.getDataRange().getValues();
    if (values.length < 2) return [];

    const headers = values.shift().map(String);
    const parsed = values
      .filter(function(row) {
        return row.some(function(value) {
          return value !== "";
        });
      })
      .map(function(row) {
        return headers.reduce(function(record, header, index) {
          record[header] =
            row[index] instanceof Date ? row[index].toISOString() : row[index];
          return record;
        }, {});
      });

    if (options.useCache) {
      this.cachePut(cacheKey, parsed, options.ttlSeconds);
    }
    return parsed;
  },

  indexBy: function(name, field, options) {
    const keyField = field || (typeof TABLE_KEYS !== "undefined" && TABLE_KEYS[name]);
    if (!keyField) throw new Error("No index field specified for table: " + name);
    const rows = this.records(name, options);
    const map = {};
    for (let i = 0; i < rows.length; i++) {
      const k = rows[i][keyField];
      if (k !== undefined && k !== null && k !== "") {
        map[String(k)] = rows[i];
      }
    }
    return map;
  },

  findByField: function(name, field, value, options) {
    const target = String(value);
    return this.records(name, options).filter(function(row) {
      return String(row[field]) === target;
    });
  },

  toRowArray_: function(headers, record) {
    return headers.map(function(header) {
      const val = record[header];
      return val === undefined || val === null ? "" : val;
    });
  },

  append: function(name, record) {
    return this.appendBatch(name, [record])[0];
  },

  appendBatch: function(name, records) {
    if (!records || !records.length) return [];
    const headers = SCHEMAS[name];
    if (!headers) throw new Error("Unknown table: " + name);
    const self = this;

    return this.withLock(function() {
      const sheet = self.sheet(name);
      SecurityService.assertNotSourceSpreadsheet(sheet.getParent().getId());
      const rows = records.map(function(record) {
        return self.toRowArray_(headers, record);
      });
      const startRow = Math.max(sheet.getLastRow() + 1, 2);
      sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
      self.cacheRemove("TABLE_" + name);
      return records;
    });
  },

  replaceTable: function(name, records) {
    const headers = SCHEMAS[name];
    if (!headers) throw new Error("Unknown table: " + name);
    const self = this;
    const list = records || [];

    return this.withLock(function() {
      const sheet = self.sheet(name);
      SecurityService.assertNotSourceSpreadsheet(sheet.getParent().getId());
      const lastRow = sheet.getLastRow();
      const maxCols = Math.max(sheet.getLastColumn(), headers.length);

      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      if (lastRow > 1) {
        sheet.getRange(2, 1, lastRow - 1, maxCols).clearContent();
      }
      if (list.length > 0) {
        const rows = list.map(function(record) {
          return self.toRowArray_(headers, record);
        });
        sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
      }
      self.cacheRemove("TABLE_" + name);
      return list.length;
    });
  },

  upsertBatch: function(name, records, keyField) {
    if (!records || !records.length) return { inserted: 0, updated: 0, total: 0 };
    const headers = SCHEMAS[name];
    if (!headers) throw new Error("Unknown table: " + name);
    const pk = keyField || TABLE_KEYS[name];
    if (!pk) throw new Error("No primary key defined for table: " + name);
    const self = this;

    return this.withLock(function() {
      const sheet = self.sheet(name);
      SecurityService.assertNotSourceSpreadsheet(sheet.getParent().getId());
      const existing = self.records(name, { useCache: false });
      const indexByKey = {};
      const merged = existing.slice();

      for (let i = 0; i < merged.length; i++) {
        const k = merged[i][pk];
        if (k !== undefined && k !== null && k !== "") {
          indexByKey[String(k)] = i;
        }
      }

      let inserted = 0;
      let updated = 0;
      for (let j = 0; j < records.length; j++) {
        const incoming = records[j];
        const keyVal = incoming[pk];
        if (keyVal === undefined || keyVal === null || keyVal === "") {
          throw new Error("Missing primary key '" + pk + "' in upsertBatch for table " + name);
        }
        const keyStr = String(keyVal);
        if (Object.prototype.hasOwnProperty.call(indexByKey, keyStr)) {
          const idx = indexByKey[keyStr];
          merged[idx] = Object.assign({}, merged[idx], incoming);
          updated++;
        } else {
          indexByKey[keyStr] = merged.length;
          merged.push(incoming);
          inserted++;
        }
      }

      const lastRow = sheet.getLastRow();
      const maxCols = Math.max(sheet.getLastColumn(), headers.length);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      if (lastRow > 1) {
        sheet.getRange(2, 1, lastRow - 1, maxCols).clearContent();
      }
      if (merged.length > 0) {
        const rows = merged.map(function(record) {
          return self.toRowArray_(headers, record);
        });
        sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
      }

      self.cacheRemove("TABLE_" + name);
      return { inserted: inserted, updated: updated, total: merged.length };
    });
  },

  getSetting: function(key, defaultValue) {
    try {
      const rows = this.records(APP.SHEETS.SETTINGS, { useCache: true });
      const hit = rows.find(function(r) {
        return String(r.key) === String(key);
      });
      return hit !== undefined && hit.value !== "" ? hit.value : defaultValue;
    } catch (err) {
      return defaultValue;
    }
  },

  setSetting: function(key, value, description) {
    return this.upsertBatch(
      APP.SHEETS.SETTINGS,
      [
        {
          key: String(key),
          value: value === undefined || value === null ? "" : String(value),
          description: description || "",
        },
      ],
      "key"
    );
  },
};

function auditLog_(actor, action, entity, entityId, details) {
  try {
    const sheet = Database.sheet(APP.SHEETS.AUDIT_LOG);
    SecurityService.assertNotSourceSpreadsheet(sheet.getParent().getId());
    sheet.appendRow([
      new Date().toISOString(),
      actor || "system",
      action,
      entity,
      entityId || "",
      typeof details === "string" ? details : JSON.stringify(details || ""),
    ]);
  } catch (err) {
    console.warn("Audit log failed: " + err.message);
  }
}
