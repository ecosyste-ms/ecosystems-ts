import { PackageURL } from "packageurl-js";

import {
  DEFAULT_REGISTRY_BY_PURL_TYPE,
  REGISTRY_URLS_BY_PURL_TYPE,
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

/**
 * Repository URLs that mean a type's default registry but differ from the URL ecosyste.ms
 * lists for it. From the `default_repository_url` values in package-url/purl-spec.
 */
export const DEFAULT_REPOSITORY_URLS: Readonly<Record<string, readonly string[]>> = {
  bazel: ["https://bcr.bazel.build"],
  cocoapods: ["https://cdn.cocoapods.org"],
  conan: ["https://center.conan.io"],
  conda: ["https://repo.anaconda.com"],
  cpan: ["https://www.cpan.org"],
  hex: ["https://repo.hex.pm"],
  julia: ["https://github.com/JuliaRegistries/General"],
  maven: ["https://repo.maven.apache.org/maven2", "https://repo1.maven.org/maven2"],
  nix: ["https://github.com/NixOS/nixpkgs"],
  pub: ["https://pub.dartlang.org"],
  spack: ["https://github.com/spack/spack-packages"],
  vcpkg: ["https://github.com/microsoft/vcpkg"],
};

/** Types whose `distro` qualifier names a release with its own registry. */
const DISTRO_TYPES = new Set(["apk", "deb", "rpm"]);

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
    ...Object.keys(REGISTRY_URLS_BY_PURL_TYPE).map(
      (type) => [type, registryForEcosystemsType(type) ?? ""] as const,
    ),
    ...Object.entries(PURL_TYPE_ALIASES).map(
      ([purlType, type]) => [purlType, registryForEcosystemsType(type) ?? ""] as const,
    ),
  ]),
);

/** Compares repository URLs without scheme, case or trailing slash. */
export function sameRepositoryUrl(a: string, b: string): boolean {
  const normalize = (url: string) =>
    url
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/+$/, "");
  return normalize(a) === normalize(b);
}

/** `debian-12.5` -> `debian-12`, `alpine-3.18.4` -> `alpine-v3.18`. */
function registryForDistro(distro: string, names: readonly string[]): string | null {
  const find = (value: string) => names.find((name) => name.toLowerCase() === value);
  let name = distro.toLowerCase();
  for (;;) {
    const match = find(name) ?? find(name.replace(/-(?=\d)/, "-v"));
    if (match) return match;
    const dot = name.lastIndexOf(".");
    if (dot < 0) return null;
    name = name.slice(0, dot);
  }
}

/** The ecosyste.ms `purl_type` values a PURL could belong to. */
function ecosystemsTypes(type: string, namespace: string | null | undefined): string[] {
  const vendors = own(VENDOR_TO_PURL_TYPE, type);
  if (!vendors) return [own(PURL_TYPE_ALIASES, type) ?? type];
  if (!namespace) return [type, ...Object.values(vendors)];
  return [own(vendors, namespace.toLowerCase()) ?? type];
}

/**
 * The ecosyste.ms registry name for a PURL, or null when we cannot resolve one.
 *
 * A `distro` or `repository_url` qualifier must match a registry; the default is used only
 * when neither is given.
 */
export function purlToRegistry(purl: PackageURL): string | null {
  const type = purl.type.toLowerCase();

  const { distro: distroQualifier, repository_url: repositoryUrl } = purl.qualifiers ?? {};
  const distro = DISTRO_TYPES.has(type) ? distroQualifier : undefined;
  if (distro || repositoryUrl) {
    const types = ecosystemsTypes(type, purl.namespace);
    const registries = types.flatMap((t) =>
      Object.entries(own(REGISTRY_URLS_BY_PURL_TYPE, t) ?? {}),
    );
    const byDistro =
      distro &&
      registryForDistro(
        distro,
        registries.map(([name]) => name),
      );
    if (byDistro) return byDistro;
    if (!repositoryUrl) return null;

    const byUrl = registries.find(([, url]) => sameRepositoryUrl(url, repositoryUrl));
    if (byUrl) return byUrl[0];
    const isDefault = own(DEFAULT_REPOSITORY_URLS, type)?.some((url) =>
      sameRepositoryUrl(url, repositoryUrl),
    );
    return isDefault ? registryForEcosystemsType(type) : null;
  }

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
 * The per-ecosystem rules are empirical, not derivable from any spec.
 */
export function purlToName(purl: PackageURL): string {
  const { namespace, name, type } = purl;
  if (!namespace) return name;

  switch (type) {
    case "maven":
      // Maven uses colon separator for group:artifact
      return `${namespace}:${name}`;
    case "puppet":
      return `${namespace}-${name}`;
    case "terraform": {
      // The PURL is owner/provider/name; the registry name is owner/name/provider.
      const [owner, ...provider] = namespace.split("/");
      return [owner, name, ...provider].join("/");
    }
    case "freebsd":
      // The namespace is the ports category, which the registry leaves out.
      return name;
    case "alpm":
    case "apk":
    case "deb":
    case "rpm":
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
