import { ObjectId } from "mongodb";
import type { DepartmentStatus } from "./department.interface.js";

export type DepartmentValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

export interface DepartmentCreatePayload {
  name: string;
  description: string;
  iconName: string;
  status: DepartmentStatus;
}

export interface DepartmentUpdatePayload {
  name?: string;
  description?: string;
  iconName?: string;
  status?: DepartmentStatus;
}

export const DEPARTMENT_STATUSES = ["active", "inactive"] as const;

const MAX_NAME_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 1000;
const MAX_ICON_NAME_LENGTH = 60;

/**
 * Lucide icon names are kebab-case identifiers such as `heart-pulse`.
 * Only the name string is stored; the icon component is resolved client-side.
 */
const LUCIDE_ICON_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const departmentCreateSchema = {
  allowedFields: ["name", "description", "iconName", "status"] as const,
  requiredFields: ["name"] as const,
  defaults: {
    description: "",
    iconName: "stethoscope",
    status: "active" as DepartmentStatus,
  },
  maxNameLength: MAX_NAME_LENGTH,
  maxDescriptionLength: MAX_DESCRIPTION_LENGTH,
  maxIconNameLength: MAX_ICON_NAME_LENGTH,
} as const;

export const departmentUpdateSchema = {
  allowedFields: ["name", "description", "iconName", "status"] as const,
  maxNameLength: MAX_NAME_LENGTH,
  maxDescriptionLength: MAX_DESCRIPTION_LENGTH,
  maxIconNameLength: MAX_ICON_NAME_LENGTH,
} as const;

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asSingle = (value: unknown): unknown =>
  Array.isArray(value) ? value[0] : value;

const hasOnlyAllowedFields = (
  payload: UnknownRecord,
  allowed: readonly string[],
  errors: string[],
) => {
  const allowedSet = new Set<string>(allowed);
  for (const key of Object.keys(payload)) {
    if (!allowedSet.has(key)) {
      errors.push(`Field '${key}' is not allowed.`);
    }
  }
};

const normalizeName = (value: string): string =>
  value.trim().replace(/\s+/g, " ");

const parseName = (
  value: unknown,
  errors: string[],
  required: boolean,
): string | undefined => {
  const raw = asSingle(value);
  if (raw === undefined || raw === "") {
    if (required) errors.push("Field 'name' is required.");
    return undefined;
  }
  if (typeof raw !== "string") {
    errors.push("Field 'name' must be a string.");
    return undefined;
  }

  const name = normalizeName(raw);
  if (name.length === 0) {
    errors.push("Field 'name' must be a non-empty string.");
    return undefined;
  }
  if (name.length > MAX_NAME_LENGTH) {
    errors.push(
      `Field 'name' must be at most ${MAX_NAME_LENGTH} characters.`,
    );
    return undefined;
  }
  return name;
};

const parseDescription = (
  value: unknown,
  errors: string[],
): string | undefined => {
  const raw = asSingle(value);
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    errors.push("Field 'description' must be a string.");
    return undefined;
  }

  const description = raw.trim();
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    errors.push(
      `Field 'description' must be at most ${MAX_DESCRIPTION_LENGTH} characters.`,
    );
    return undefined;
  }
  return description;
};

const parseIconName = (
  value: unknown,
  errors: string[],
): string | undefined => {
  const raw = asSingle(value);
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    errors.push("Field 'iconName' must be a string.");
    return undefined;
  }

  const iconName = raw.trim();
  if (
    iconName.length === 0 ||
    iconName.length > MAX_ICON_NAME_LENGTH ||
    !LUCIDE_ICON_NAME_PATTERN.test(iconName)
  ) {
    errors.push(
      "Field 'iconName' must be a valid Lucide icon name in kebab-case (e.g. 'heart-pulse').",
    );
    return undefined;
  }
  return iconName;
};

const parseStatus = (
  value: unknown,
  errors: string[],
): DepartmentStatus | undefined => {
  const raw = asSingle(value);
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    errors.push("Field 'status' must be a string.");
    return undefined;
  }

  const status = raw.trim().toLowerCase();
  if (!(DEPARTMENT_STATUSES as readonly string[]).includes(status)) {
    errors.push(
      `Field 'status' must be one of: ${DEPARTMENT_STATUSES.join(", ")}.`,
    );
    return undefined;
  }
  return status as DepartmentStatus;
};

/**
 * Validates a department id from the request path. Requires the canonical
 * 24-character hex form: `ObjectId.isValid` alone also accepts arbitrary
 * 12-character strings, which are not real ObjectId representations.
 */
export const parseDepartmentIdParam = (
  input: unknown,
): DepartmentValidationResult<ObjectId> => {
  const raw = asSingle(input);

  if (typeof raw !== "string" || !/^[0-9a-fA-F]{24}$/.test(raw)) {
    return {
      ok: false,
      errors: ["Field 'id' must be a valid MongoDB ObjectId."],
    };
  }

  return { ok: true, data: new ObjectId(raw) };
};

export const parseDepartmentCreatePayload = (
  input: unknown,
): DepartmentValidationResult<DepartmentCreatePayload> => {
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  const errors: string[] = [];
  hasOnlyAllowedFields(input, departmentCreateSchema.allowedFields, errors);

  const name = parseName(input.name, errors, true);
  const description =
    input.description === undefined
      ? departmentCreateSchema.defaults.description
      : parseDescription(input.description, errors);
  const iconName =
    input.iconName === undefined
      ? departmentCreateSchema.defaults.iconName
      : parseIconName(input.iconName, errors);
  const status =
    input.status === undefined
      ? departmentCreateSchema.defaults.status
      : parseStatus(input.status, errors);

  if (
    errors.length > 0 ||
    !name ||
    description === undefined ||
    !iconName ||
    !status
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: { name, description, iconName, status },
  };
};

export const parseDepartmentUpdatePayload = (
  input: unknown,
): DepartmentValidationResult<DepartmentUpdatePayload> => {
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  const errors: string[] = [];
  hasOnlyAllowedFields(input, departmentUpdateSchema.allowedFields, errors);

  const data: DepartmentUpdatePayload = {};

  if (input.name !== undefined) {
    const name = parseName(input.name, errors, false);
    if (name !== undefined) data.name = name;
  }

  if (input.description !== undefined) {
    const description = parseDescription(input.description, errors);
    if (description !== undefined) data.description = description;
  }

  if (input.iconName !== undefined) {
    const iconName = parseIconName(input.iconName, errors);
    if (iconName !== undefined) data.iconName = iconName;
  }

  if (input.status !== undefined) {
    const status = parseStatus(input.status, errors);
    if (status !== undefined) data.status = status;
  }

  if (Object.keys(data).length === 0 && errors.length === 0) {
    errors.push("At least one valid field must be provided for update.");
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data };
};
