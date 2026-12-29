import { PackageURL } from "packageurl-js";

import {
  DEFAULT_REGISTRY_BY_PURL_TYPE,
  REGISTRIES_WITHOUT_DEFAULT,
} from "./generated/registries.js";

/**
 * PURL type -> ecosyste.ms `purl_type`, where the two differ. PURLs with a distro vendor
 * use {@link VENDOR_TO_PURL_TYPE} instead.
 */
export const PURL_TYPE_ALIASES: Readonly<Record<string, string>> = {
  apk: "alpine",
  deb: "debian",
  openvsx: "vscode-extension", // renamed upstream
};

/**
 * PURL type -> distro vendor (the namespace) -> ecosyste.ms `purl_type`. An unlisted vendor
 * resolves to null rather than to another distro's package.
 */
export const VENDOR_TO_PURL_TYPE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  alpm: { arch: "alpm" },
  apk: { adelie: "adelie", alpine: "alpine", postmarketos: "postmarketos" },
  deb: { debian: "debian", ubuntu: "ubuntu" },
};

/**
 * Used instead of the API's `default` where that is missing or wrong. Null means "do not
 * resolve".
 */
export const REGISTRY_OVERRIDES: Readonly<Record<string, string | null>> = {
  // No default upstream; the rolling branch never needs bumping.
  alpine: "alpine-edge",
  postmarketos: "postmarketos-master",
  // The default is Ollama, which is wrong for container images.
  oci: null,
};

/** Own-property lookup, so `constructor` does not find `Object.prototype` members. */
function own<V>(table: Readonly<Record<string, V>>, key: string): V | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

function registryForEcosystemsType(type: string): string | null {
  const override = own(REGISTRY_OVERRIDES, type);
  if (override !== undefined) return override;
  return own(DEFAULT_REGISTRY_BY_PURL_TYPE, type) ?? null;
}

/**
 * Maps PURL types to ecosyste.ms registry *names*.
 *
 * Bulk lookup takes PURLs, but the per-package endpoints are
 * `/registries/{registry}/packages/{name}`, and a registry name is not a PURL type.
 *
 * Derived from the generated snapshot plus the hand-written layer above. Keys span both
 * vocabularies: `debian` and `deb` both resolve. A type we do not resolve is either absent
 * or an empty string; {@link purlToRegistry} returns null for both.
 */
export const PURL_TYPE_TO_REGISTRY: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries([
    ...Object.keys(DEFAULT_REGISTRY_BY_PURL_TYPE).map(
      (type) => [type, registryForEcosystemsType(type) ?? ""] as const,
    ),
    ...Object.keys(REGISTRIES_WITHOUT_DEFAULT).map(
      (type) => [type, registryForEcosystemsType(type) ?? ""] as const,
    ),
    ...Object.entries(PURL_TYPE_ALIASES).map(
      ([purlType, type]) => [purlType, registryForEcosystemsType(type) ?? ""] as const,
    ),
  ]),
);

/** The ecosyste.ms registry name for a PURL, or null when we cannot resolve one. */
export function purlToRegistry(purl: PackageURL): string | null {
  const type = purl.type.toLowerCase();

  const vendors = own(VENDOR_TO_PURL_TYPE, type);
  if (vendors && purl.namespace) {
    const vendorType = own(vendors, purl.namespace.toLowerCase());
    return vendorType ? registryForEcosystemsType(vendorType) : null;
  }

  return registryForEcosystemsType(own(PURL_TYPE_ALIASES, type) ?? type);
}

/**
 * Assembles the ecosyste.ms package name from a PURL's namespace and name.
 *
 * The per-ecosystem rules are empirical, not derivable from any spec: Maven joins with a
 * colon, the distro types discard the namespace entirely, everything else joins with a
 * slash.
 */
export function purlToName(purl: PackageURL): string {
  const { namespace, name, type } = purl;
  if (!namespace) return name;

  switch (type) {
    case "maven":
      // Maven uses colon separator for group:artifact
      return `${namespace}:${name}`;
    case "alpm":
    case "apk":
    case "deb":
      // The namespace is the distro vendor, which the registry name already encodes:
      // `/registries/debian-12/packages/debian%2Fcurl` is a 404, `.../curl` is a 200.
      return name;
    default:
      // Most ecosystems use slash separator
      return `${namespace}/${name}`;
  }
}

/** Parses a PURL string, tolerating a missing `pkg:` scheme (`gem/rails@7.0.0`). */
export function parsePurl(value: string): PackageURL {
  return PackageURL.fromString(value.startsWith("pkg:") ? value : `pkg:${value}`);
}

/** PURL types that have an ecosyste.ms registry mapping. */
export function supportedPurlTypes(): string[] {
  return Object.entries(PURL_TYPE_TO_REGISTRY)
    .filter(([, registry]) => registry !== "")
    .map(([type]) => type);
}

export { PackageURL };
