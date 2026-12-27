import type { z } from "zod";

export interface ValidationDetail {
  field: string;
  message: string;
}

/** The body of a `400 validation_error` response. */
export interface ValidationErrorBody {
  error: "validation_error";
  details: ValidationDetail[];
}

/** Turns zod issues into `[{field, message}]`. Root-level issues use the field `body`. */
export function validationDetails(error: z.ZodError): ValidationDetail[] {
  return error.issues.flatMap((issue) => {
    if (issue.code === "unrecognized_keys") {
      return issue.keys.map((key) => ({ field: key, message: "Unknown field" }));
    }
    const field = issue.path.length > 0 ? issue.path.join(".") : "body";
    return [{ field, message: issue.message }];
  });
}

/** zod type error message: "Required" for a missing field, "Must be a string" otherwise. */
export function requiredString(issue: { input?: unknown }): string {
  return issue.input === undefined ? "Required" : "Must be a string";
}

/** String length in Unicode code points, not UTF-16 code units. */
export function codePointLength(value: string): number {
  return [...value].length;
}

export function validationErrorBody(details: ValidationDetail[]): ValidationErrorBody {
  return { error: "validation_error", details };
}
