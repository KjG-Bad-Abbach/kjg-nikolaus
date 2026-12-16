/**
 * String utility functions
 * Migrated from Alpine.js frontend (lines 1921-1928)
 */

/**
 * Trims whitespace and soft hyphens from a string
 * Soft hyphen: \u00AD
 */
function trim(value) {
  return (value || '').replace(/^[\s\u00AD]+|\u00AD+|[\s\u00AD]+$/g, '');
}

/**
 * Checks if a string has content after trimming
 */
function isFilled(value) {
  return !!trim(value);
}

exports.trim = trim;
exports.isFilled = isFilled;
