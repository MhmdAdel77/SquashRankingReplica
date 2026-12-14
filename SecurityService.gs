/**
 * Security, access control, read-only source guard, and input sanitization.
 */
const SecurityService = {
  ROLE_WEIGHTS: Object.freeze({
    PUBLIC: 0,
    VIEWER: 1,
    DATA_OPERATOR: 2,
    ADMIN: 3,
    SUPER_ADMIN: 4,
  }),

  /**
   * Ensures the official ranking source spreadsheet is never modified.
   */
  assertNotSourceSpreadsheet: function(spreadsheetId) {
    if (!spreadsheetId) return;
    if (String(spreadsheetId).trim() === String(APP.SOURCE_SPREADSHEET_ID).trim()) {
      throw new Error(
        "SECURITY VIOLATION: Attempted write to read-only official source spreadsheet (" +
          APP.SOURCE_SPREADSHEET_ID +
          ")."
      );
    }
  },

  /**
   * Resolves the current active user and their ESLI role.
   */
  getCurrentUser: function() {
    let email = "";
    try {
      if (typeof Session !== "undefined" && Session.getActiveUser) {
        email = String(Session.getActiveUser().getEmail() || "").trim().toLowerCase();
      }
    } catch (err) {
      email = "";
    }

    if (!email) {
      return {
        email: "",
        displayName: "Public Visitor",
        role: APP.ROLES.PUBLIC,
        authenticated: false,
      };
    }

    try {
      const bootstrapAdmin = PropertiesService.getScriptProperties()
        .getProperty("BOOTSTRAP_ADMIN_EMAIL");
      if (bootstrapAdmin && bootstrapAdmin.trim().toLowerCase() === email) {
        return {
          email: email,
          displayName: email,
          role: APP.ROLES.SUPER_ADMIN,
          authenticated: true,
        };
      }
    } catch (err) {
      // Ignore property read issues when running outside full GAS context.
    }

    try {
      const users = Database.records(APP.SHEETS.USERS, { useCache: true });
      const matched = users.find(function(u) {
        return (
          String(u.email || "").trim().toLowerCase() === email &&
          String(u.active).toLowerCase() !== "false"
        );
      });
      if (matched) {
        return {
          userId: matched.user_id,
          email: email,
          displayName: matched.display_name || email,
          role: matched.role || APP.ROLES.VIEWER,
          authenticated: true,
        };
      }
    } catch (err) {
      // Users table may not exist during initial setup.
    }

    try {
      if (typeof Session !== "undefined" && Session.getEffectiveUser) {
        const effectiveEmail = String(Session.getEffectiveUser().getEmail() || "")
          .trim()
          .toLowerCase();
        if (effectiveEmail && effectiveEmail === email) {
          return {
            email: email,
            displayName: email,
            role: APP.ROLES.SUPER_ADMIN,
            authenticated: true,
          };
        }
      }
    } catch (err) {
      // Ignore if unavailable.
    }

    return {
      email: email,
      displayName: email,
      role: APP.ROLES.VIEWER,
      authenticated: true,
    };
  },

  hasRole: function(userRole, requiredRole) {
    const userWeight = this.ROLE_WEIGHTS[String(userRole || "PUBLIC")] || 0;
    const reqWeight = this.ROLE_WEIGHTS[String(requiredRole || "PUBLIC")] || 0;
    return userWeight >= reqWeight;
  },

  verifyAdminPin: function(pin) {
    const provided = String(pin || "").trim();
    if (!provided) return false;
    try {
      const props = PropertiesService.getScriptProperties();
      const adminPin = String(props.getProperty("ADMIN_PIN") || "").trim();
      const bridgeToken = String(props.getProperty("BRIDGE_TOKEN") || "").trim();
      if (adminPin && provided === adminPin) return true;
      if (bridgeToken && provided === bridgeToken) return true;
    } catch (err) {
      return false;
    }
    return false;
  },

  requireRole: function(requiredRole, actionName, adminPin) {
    const user = this.getCurrentUser();
    if (this.hasRole(user.role, requiredRole)) {
      return user;
    }
    if (adminPin && this.verifyAdminPin(adminPin)) {
      return {
        email: user.email || "admin_pin",
        displayName: "Admin (PIN)",
        role: APP.ROLES.ADMIN,
        authenticated: true,
      };
    }
    auditLog_(
      user.email || "anonymous",
      "ACCESS_DENIED",
      "Security",
      actionName || "unknown",
      "Required role " + requiredRole + ", actual role " + user.role
    );
    throw new Error(
      "Unauthorized: action '" +
        (actionName || "operation") +
        "' requires role " +
        requiredRole +
        ". أدخل رمز الإدارة (Admin PIN) في أعلى تبويب الإدارة."
    );
  },

  escapeHtml: function(value) {
    return String(value === undefined || value === null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  sanitizeInput: function(value, maxLength) {
    const limit = maxLength || 500;
    const cleaned = String(value === undefined || value === null ? "" : value)
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .trim();
    return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
  },

  generateId: function(prefix) {
    const cleanPrefix = String(prefix || "ID")
      .replace(/[^A-Za-z0-9_]/g, "")
      .toUpperCase();
    if (typeof Utilities !== "undefined" && Utilities.getUuid) {
      return cleanPrefix + "_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12).toUpperCase();
    }
    return (
      cleanPrefix +
      "_" +
      Date.now().toString(36).toUpperCase() +
      Math.random().toString(36).slice(2, 8).toUpperCase()
    );
  },
};
