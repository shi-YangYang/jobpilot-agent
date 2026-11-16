import type { CompanionReadiness } from "./contracts";

export function assertReadOnlyAccess(paired: boolean): void {
  if (!paired) throw new Error("companion_not_paired");
}

export function assertConnectorAccess(
  paired: boolean,
  localCompatible: boolean,
  readiness: CompanionReadiness,
): void {
  if (!paired) throw new Error("companion_not_paired");
  if (!localCompatible || !readiness.local_compatibility_override) {
    throw new Error("local_connector_incompatible");
  }
  if (
    !readiness.enabled ||
    !readiness.configured ||
    readiness.connector_state === "incompatible"
  ) {
    throw new Error("connector_not_authorized");
  }
}
