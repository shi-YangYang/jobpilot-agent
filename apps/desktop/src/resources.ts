import { existsSync } from "node:fs";
import path from "node:path";

export interface CompanionResourcePaths {
  appRoot: string;
  controlHtml: string;
  controlScript: string;
  bootstrapHtml: string;
  bootstrapScript: string;
  preloadScript: string;
}

type ResourceExists = (resourcePath: string) => boolean;

export function resolveCompanionResourcePaths(
  appRoot: string,
): CompanionResourcePaths {
  const resolvedAppRoot = path.resolve(appRoot);
  return {
    appRoot: resolvedAppRoot,
    controlHtml: path.join(resolvedAppRoot, "src", "control.html"),
    controlScript: path.join(resolvedAppRoot, "dist", "src", "control.js"),
    bootstrapHtml: path.join(resolvedAppRoot, "src", "bootstrap.html"),
    bootstrapScript: path.join(resolvedAppRoot, "dist", "src", "bootstrap.js"),
    preloadScript: path.join(resolvedAppRoot, "dist", "src", "preload.js"),
  };
}

export function assertCompanionResourcePaths(
  resources: CompanionResourcePaths,
  resourceExists: ResourceExists = existsSync,
): CompanionResourcePaths {
  const requiredResources: ReadonlyArray<readonly [string, string]> = [
    ["control_html", resources.controlHtml],
    ["control_script", resources.controlScript],
    ["bootstrap_html", resources.bootstrapHtml],
    ["bootstrap_script", resources.bootstrapScript],
    ["preload_script", resources.preloadScript],
  ];
  const missing = requiredResources
    .filter(([, resourcePath]) => !resourceExists(resourcePath))
    .map(([name]) => name);

  if (missing.length > 0) {
    throw new Error(`companion_required_resource_missing:${missing.join(",")}`);
  }
  return resources;
}
