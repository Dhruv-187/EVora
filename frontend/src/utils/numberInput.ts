export interface NumericRule {
  label: string;
  min?: number;
  max?: number;
  integer?: boolean;
}

/**
 * Parses and validates string-backed numeric form fields cleanly so users can
 * delete characters, clear fields temporarily, or type decimals (e.g. "24.5")
 * without React snapping the field back to 0.
 */
export function validateNumericField(
  rawValue: string,
  rule: NumericRule
): { valid: true; value: number; error: null } | { valid: false; value: null; error: string } {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { valid: false, value: null, error: `${rule.label} is required.` };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return { valid: false, value: null, error: `${rule.label} must be a valid number.` };
  }
  if (rule.integer && !Number.isInteger(num)) {
    return { valid: false, value: null, error: `${rule.label} must be a whole number.` };
  }
  if (rule.min != null && num < rule.min) {
    return { valid: false, value: null, error: `${rule.label} must be at least ${rule.min}.` };
  }
  if (rule.max != null && num > rule.max) {
    return { valid: false, value: null, error: `${rule.label} cannot exceed ${rule.max}.` };
  }
  return { valid: true, value: num, error: null };
}

/**
 * Sanitizes typing inside text-mode numeric inputs (digits + single optional decimal point).
 */
export function sanitizeDecimalText(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx === -1) return cleaned;
  return cleaned.slice(0, dotIdx + 1) + cleaned.slice(dotIdx + 1).replace(/\./g, "");
}
