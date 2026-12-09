// ─── KARIXO VALIDATION UTILITIES ──────────────────────────────────────────

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export class Validator {
  static phone(value: string): ValidationResult {
    const errors: string[] = [];
    const cleaned = value.replace(/[\s\-()]+/g, "");

    if (!cleaned) {
      errors.push("شماره موبایل الزامی است");
    } else if (!/^09\d{9}$/.test(cleaned) && !/^\+98\d{10}$/.test(cleaned)) {
      errors.push("شماره موبایل معتبر نیست. مثال: ۰۹۱۲۳۴۵۶۷۸۹");
    }

    return { valid: errors.length === 0, errors };
  }

  static email(value: string): ValidationResult {
    const errors: string[] = [];
    if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      errors.push("آدرس ایمیل معتبر نیست");
    }
    return { valid: errors.length === 0, errors };
  }

  static password(value: string): ValidationResult {
    const errors: string[] = [];
    if (!value) {
      errors.push("رمز عبور الزامی است");
    } else if (value.length < 6) {
      errors.push("رمز عبور باید حداقل ۶ کاراکتر باشد");
    } else if (value.length > 100) {
      errors.push("رمز عبور نمی‌تواند بیشتر از ۱۰۰ کاراکتر باشد");
    }
    return { valid: errors.length === 0, errors };
  }

  static required(value: unknown, fieldName: string): ValidationResult {
    const errors: string[] = [];
    if (!value || (typeof value === "string" && !value.trim())) {
      errors.push(`${fieldName} الزامی است`);
    }
    return { valid: errors.length === 0, errors };
  }

  static minLength(value: string, min: number, fieldName: string): ValidationResult {
    const errors: string[] = [];
    if (value.length < min) {
      errors.push(`${fieldName} باید حداقل ${min} کاراکتر باشد`);
    }
    return { valid: errors.length === 0, errors };
  }

  static maxLength(value: string, max: number, fieldName: string): ValidationResult {
    const errors: string[] = [];
    if (value.length > max) {
      errors.push(`${fieldName} نمی‌تواند بیشتر از ${max} کاراکتر باشد`);
    }
    return { valid: errors.length === 0, errors };
  }

  static numberRange(
    value: number,
    min: number,
    max: number,
    fieldName: string
  ): ValidationResult {
    const errors: string[] = [];
    if (isNaN(value)) {
      errors.push(`${fieldName} باید یک عدد باشد`);
    } else {
      if (value < min) errors.push(`${fieldName} باید حداقل ${min.toLocaleString("fa-IR")} باشد`);
      if (value > max) errors.push(`${fieldName} نمی‌تواند بیشتر از ${max.toLocaleString("fa-IR")} باشد`);
    }
    return { valid: errors.length === 0, errors };
  }

  static nationalCode(value: string): ValidationResult {
    const errors: string[] = [];
    if (value && !/^\d{10}$/.test(value)) {
      errors.push("کد ملی باید ۱۰ رقم باشد");
    }
    return { valid: errors.length === 0, errors };
  }

  static fileSize(file: File, maxBytes: number): ValidationResult {
    const errors: string[] = [];
    if (file.size > maxBytes) {
      const maxMB = (maxBytes / (1024 * 1024)).toFixed(1);
      errors.push(`حجم فایل نباید بیشتر از ${maxMB} مگابایت باشد`);
    }
    return { valid: errors.length === 0, errors };
  }

  static fileType(file: File, allowedTypes: string[]): ValidationResult {
    const errors: string[] = [];
    if (!allowedTypes.includes(file.type)) {
      const types = allowedTypes.map((t) => t.split("/")[1]).join("، ");
      errors.push(`فرمت فایل مجاز نیست. فرمت‌های مجاز: ${types}`);
    }
    return { valid: errors.length === 0, errors };
  }

  static combine(...results: ValidationResult[]): ValidationResult {
    const errors = results.flatMap((r) => r.errors);
    return { valid: errors.length === 0, errors };
  }
}

// Persian number utilities
export function toPersianNumber(num: number | string): string {
  const persianDigits = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];
  return String(num).replace(/\d/g, (d) => persianDigits[parseInt(d)]);
}

export function toEnglishNumber(str: string): string {
  const persianDigits = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];
  const arabicDigits = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
  let result = str;
  [...persianDigits, ...arabicDigits].forEach((d, i) => {
    result = result.replace(new RegExp(d, "g"), String(i % 10));
  });
  return result;
}
