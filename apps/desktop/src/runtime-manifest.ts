import { readFileSync } from "node:fs";
import path from "node:path";

export interface DesktopRuntimeManifest {
  schema_version: 1;
  runtime_kind?: "standalone";
  app_version: string;
  compose_project: "jobpilot";
  compose_file: string;
  environment_template: string;
  frontend_origin: string;
  required_services: ["db", "backend", "frontend"];
  backend_image: string;
  frontend_image: string;
  image_tag: string;
}

export interface ResolvedDesktopRuntime {
  manifest: DesktopRuntimeManifest;
  runtimeDirectory: string;
  composePath: string;
  environmentTemplatePath: string;
}

export function resolveRuntimeDirectory(
  appRoot: string,
  isPackaged: boolean,
  resourcesPath: string,
): string {
  return isPackaged
    ? path.join(resourcesPath, "runtime")
    : path.resolve(appRoot, "..", "..");
}

const allowedKeys = new Set([
  "schema_version",
  "app_version",
  "compose_project",
  "compose_file",
  "environment_template",
  "frontend_origin",
  "required_services",
  "backend_image",
  "frontend_image",
  "image_tag",
]);

function safeChildPath(
  root: string,
  relativeName: unknown,
  code: string,
): string {
  if (
    typeof relativeName !== "string" ||
    !/^[0-9A-Za-z._-]{1,80}$/u.test(relativeName)
  ) {
    throw new Error(code);
  }
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relativeName);
  if (path.dirname(resolved) !== resolvedRoot) throw new Error(code);
  return resolved;
}

export function parseRuntimeManifest(value: unknown): DesktopRuntimeManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("runtime_manifest_invalid");
  }
  const record = value as Record<string, unknown>;
  if (record.runtime_kind === "standalone") {
    if (
      record.schema_version !== 1 ||
      record.app_version !== "0.3.0" ||
      record.frontend_origin !== "http://127.0.0.1:8080" ||
      Object.keys(record).sort().join(",") !==
        "app_version,frontend_origin,runtime_kind,schema_version"
    )
      throw new Error("runtime_manifest_invalid");
    return {
      schema_version: 1,
      runtime_kind: "standalone",
      app_version: "0.3.0",
      frontend_origin: record.frontend_origin,
      compose_project: "jobpilot",
      compose_file: "unused",
      environment_template: "unused",
      required_services: ["db", "backend", "frontend"],
      backend_image: "",
      frontend_image: "",
      image_tag: "",
    };
  }
  if (Object.keys(record).some((key) => !allowedKeys.has(key))) {
    throw new Error("runtime_manifest_unknown_field");
  }
  if (record.schema_version !== 1)
    throw new Error("runtime_manifest_schema_unsupported");
  if (record.compose_project !== "jobpilot")
    throw new Error("runtime_manifest_project_invalid");
  if (
    typeof record.app_version !== "string" ||
    !/^\d+\.\d+\.\d+$/u.test(record.app_version) ||
    typeof record.image_tag !== "string" ||
    !/^v?\d+\.\d+\.\d+$/u.test(record.image_tag) ||
    record.image_tag.replace(/^v/u, "") !== record.app_version
  ) {
    throw new Error("runtime_manifest_version_invalid");
  }
  const origin = new URL(String(record.frontend_origin));
  if (
    origin.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(origin.hostname) ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  ) {
    throw new Error("runtime_manifest_origin_invalid");
  }
  const services = record.required_services;
  if (
    !Array.isArray(services) ||
    services.length !== 3 ||
    services.join(",") !== "db,backend,frontend"
  ) {
    throw new Error("runtime_manifest_services_invalid");
  }
  for (const field of ["backend_image", "frontend_image"] as const) {
    const image = record[field];
    if (
      typeof image !== "string" ||
      !/^[a-z0-9][a-z0-9./_-]*:v?[0-9]+\.[0-9]+\.[0-9]+$/u.test(image) ||
      !image.endsWith(`:${record.image_tag}`)
    ) {
      throw new Error("runtime_manifest_image_invalid");
    }
  }
  if (
    typeof record.compose_file !== "string" ||
    typeof record.environment_template !== "string" ||
    !/^[0-9A-Za-z._-]{1,80}$/u.test(record.compose_file) ||
    !/^[0-9A-Za-z._-]{1,80}$/u.test(record.environment_template)
  ) {
    throw new Error("runtime_manifest_path_invalid");
  }
  return {
    schema_version: 1,
    app_version: record.app_version,
    compose_project: "jobpilot",
    compose_file: record.compose_file,
    environment_template: record.environment_template,
    frontend_origin: origin.origin,
    required_services: ["db", "backend", "frontend"],
    backend_image: record.backend_image as string,
    frontend_image: record.frontend_image as string,
    image_tag: record.image_tag,
  };
}

export function loadRuntimeManifest(
  runtimeDirectory: string,
  manifestName = "runtime-manifest.json",
): ResolvedDesktopRuntime {
  const resolvedDirectory = path.resolve(runtimeDirectory);
  const manifestPath = safeChildPath(
    resolvedDirectory,
    manifestName,
    "runtime_manifest_path_invalid",
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
  } catch {
    throw new Error("runtime_manifest_unreadable");
  }
  const manifest = parseRuntimeManifest(parsed);
  return {
    manifest,
    runtimeDirectory: resolvedDirectory,
    composePath: safeChildPath(
      resolvedDirectory,
      manifest.compose_file,
      "runtime_compose_path_invalid",
    ),
    environmentTemplatePath: safeChildPath(
      resolvedDirectory,
      manifest.environment_template,
      "runtime_environment_template_path_invalid",
    ),
  };
}
