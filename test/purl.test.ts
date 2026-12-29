import type { PackageURL } from "packageurl-js";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_REGISTRY_BY_PURL_TYPE,
  REGISTRY_URLS_BY_PURL_TYPE,
} from "../src/generated/registries.js";
import {
  DEFAULT_REPOSITORY_URLS,
  PURL_TYPE_ALIASES,
  parsePurl,
  purlToName,
  purlToRegistry,
  REGISTRY_OVERRIDES,
  supportedPurlTypes,
  VENDOR_TO_PURL_TYPE,
} from "../src/purl.js";

// Ported from purl_test.go.
describe("purlToRegistry", () => {
  const cases: Array<[type: string, want: string]> = [
    ["npm", "npmjs.org"],
    ["gem", "rubygems.org"],
    ["pypi", "pypi.org"],
    ["maven", "repo1.maven.org"],
    ["cargo", "crates.io"],
    ["golang", "proxy.golang.org"],
    ["nuget", "nuget.org"],
    ["composer", "packagist.org"],
    ["hex", "hex.pm"],
    ["pub", "pub.dev"],
    ["apk", "alpine-edge"],
    ["docker", "hub.docker.com"],
    ["brew", "formulae.brew.sh"],
    ["julia", "juliahub.com"],
    ["huggingface", "huggingface.co"],
  ];

  it.each(cases)("%s -> %s", (type, want) => {
    expect(purlToRegistry({ type, name: "x" } as PackageURL)).toBe(want);
  });

  it("returns null for types we do not resolve", () => {
    for (const type of ["github", "generic", "oci", "rpm", "bitbucket", "bitnami", "chef"]) {
      expect(purlToRegistry({ type, name: "x" } as PackageURL)).toBeNull();
    }
  });

  // There is no registry named `debian`, only one per release. Expected values come from
  // the snapshot, so an upstream release bump is not a failure: what is asserted is that
  // the vendor selects the right ecosystem.
  describe("deb resolves through the namespace vendor", () => {
    it.each([
      ["debian", "debian"],
      ["ubuntu", "ubuntu"],
      ["Debian", "debian"],
    ])("pkg:deb/%s/curl -> the %s default", (namespace, ecosystem) => {
      expect(purlToRegistry({ type: "deb", namespace, name: "curl" } as PackageURL)).toBe(
        DEFAULT_REGISTRY_BY_PURL_TYPE[ecosystem],
      );
    });

    it("falls back to the Debian default when no vendor is given", () => {
      expect(purlToRegistry({ type: "deb", name: "curl" } as PackageURL)).toBe(
        DEFAULT_REGISTRY_BY_PURL_TYPE.debian,
      );
    });

    it("returns null for a vendor ecosyste.ms does not carry", () => {
      const purl = { type: "deb", namespace: "raspbian", name: "curl" } as PackageURL;
      expect(purlToRegistry(purl)).toBeNull();
    });
  });

  it.each([
    ["pkg:alpm/arch/curl", "archlinux.org"],
    ["pkg:apk/alpine/curl", "alpine-edge"],
    ["pkg:apk/adelie/curl", "pkg.adelielinux.org"],
    ["pkg:apk/postmarketos/fbkeyboard", "postmarketos-master"],
    ["pkg:chocolatey/git", "community.chocolatey.org"],
    ["pkg:openvsx/redhat/java", "open-vsx.org"],
    ["pkg:vscode-extension/redhat/java", "open-vsx.org"],
  ])("%s -> %s", (purl, want) => {
    expect(purlToRegistry(parsePurl(purl))).toBe(want);
  });

  it.each(["pkg:alpm/msys2/curl", "pkg:apk/wolfi/curl", "pkg:deb/constructor/curl"])(
    "returns null for the unknown vendor in %s",
    (purl) => {
      expect(purlToRegistry(parsePurl(purl))).toBeNull();
    },
  );

  it.each([
    ["pkg:deb/debian/curl?distro=debian-13", "debian-13"],
    ["pkg:deb/debian/curl?distro=debian-12.5", "debian-12"],
    ["pkg:deb/curl?distro=ubuntu-22.04", "ubuntu-22.04"],
    ["pkg:deb/kali/curl?distro=kali-rolling", "kali-rolling"],
    ["pkg:apk/alpine/curl?distro=alpine-3.18.4", "alpine-v3.18"],
    ["pkg:rpm/fedora/curl?distro=fedora-45", "fedora-45"],
    ["pkg:rpm/openeuler/x?distro=openeuler-24.03-LTS-SP2", "openeuler-24.03-LTS-SP2"],
    ["pkg:conda/numpy?repository_url=https://conda-forge.org/", "conda-forge.org"],
    ["pkg:alpm/arch/yay?repository_url=https://aur.archlinux.org", "aur.archlinux.org"],
    ["pkg:npm/a?repository_url=https://registry.npmjs.org", "npmjs.org"],
    ["pkg:maven/a/b?repository_url=https://repo1.maven.org/maven2", "repo1.maven.org"],
    ["pkg:alpm/arch/curl?distro=arch", "archlinux.org"],
  ])("explicit %s -> %s", (purl, want) => {
    expect(purlToRegistry(parsePurl(purl))).toBe(want);
  });

  it.each([
    "pkg:deb/debian/curl?distro=debian-99",
    "pkg:deb/debian/curl?distro=ubuntu-24.04",
    "pkg:rpm/fedora/curl",
    "pkg:npm/a?repository_url=https://npm.example.com",
    "pkg:docker/a?repository_url=ghcr.io",
  ])("does not fall back to a default for %s", (purl) => {
    expect(purlToRegistry(parsePurl(purl))).toBeNull();
  });

  it("returns null for unknown types", () => {
    expect(purlToRegistry({ type: "not-a-real-type", name: "x" } as PackageURL)).toBeNull();
  });
});

describe("purlToName", () => {
  const cases: Array<[label: string, purl: Partial<PackageURL>, want: string]> = [
    ["simple npm package", { type: "npm", name: "lodash" }, "lodash"],
    ["scoped npm package", { type: "npm", namespace: "babel", name: "core" }, "babel/core"],
    [
      "maven package",
      { type: "maven", namespace: "org.apache.commons", name: "commons-lang3" },
      "org.apache.commons:commons-lang3",
    ],
    ["gem package", { type: "gem", name: "rails" }, "rails"],
    ["pypi package", { type: "pypi", name: "requests" }, "requests"],
    [
      "go package with namespace",
      { type: "golang", namespace: "github.com/go-git", name: "go-git" },
      "github.com/go-git/go-git",
    ],
    ["apk ignores namespace", { type: "apk", namespace: "alpine", name: "curl" }, "curl"],
    // The namespace is the vendor, not part of the name: "debian/curl" is a 404.
    ["deb ignores namespace", { type: "deb", namespace: "debian", name: "curl" }, "curl"],
    [
      "deb ignores ubuntu namespace",
      { type: "deb", namespace: "ubuntu", name: "curl" },
      "curl",
    ],
    ["rpm ignores namespace", { type: "rpm", namespace: "fedora", name: "curl" }, "curl"],
    ["freebsd ignores category", { type: "freebsd", namespace: "x11", name: "xterm" }, "xterm"],
    ["puppet joins with a dash", { type: "puppet", namespace: "a", name: "b" }, "a-b"],
    [
      "terraform puts the provider last",
      { type: "terraform", namespace: "owner/aws", name: "vpc" },
      "owner/vpc/aws",
    ],
    ["alpm ignores namespace", { type: "alpm", namespace: "arch", name: "curl" }, "curl"],
  ];

  it.each(cases)("%s", (_label, purl, want) => {
    expect(purlToName(purl as PackageURL)).toBe(want);
  });
});

describe("parsePurl", () => {
  const cases: Array<[input: string, type: string, name: string, version: string]> = [
    ["pkg:gem/rails@7.0.0", "gem", "rails", "7.0.0"],
    ["gem/rails@7.0.0", "gem", "rails", "7.0.0"],
    ["pkg:npm/@babel/core@7.20.0", "npm", "core", "7.20.0"],
    ["pkg:maven/org.apache.commons/commons-lang3@3.12.0", "maven", "commons-lang3", "3.12.0"],
  ];

  it.each(cases)("%s", (input, type, name, version) => {
    const purl = parsePurl(input);
    expect(purl.type).toBe(type);
    expect(purl.name).toBe(name);
    expect(purl.version).toBe(version);
  });

  it("keeps the scope as the namespace for scoped npm packages", () => {
    expect(parsePurl("pkg:npm/@babel/core@7.20.0").namespace).toBe("@babel");
  });

  it("round-trips a golang namespace containing slashes", () => {
    const purl = parsePurl("pkg:golang/github.com%2Fgo-git/go-git@v5.0.0");
    expect(purlToName(purl)).toBe("github.com/go-git/go-git");
  });

  it("throws on input that is not a PURL", () => {
    expect(() => parsePurl("nonsense")).toThrow();
  });
});

describe("supportedPurlTypes", () => {
  it("includes the common ecosystems and excludes unmapped ones", () => {
    const types = supportedPurlTypes();
    expect(types.length).toBeGreaterThan(0);
    for (const required of ["npm", "gem", "pypi", "maven", "cargo", "golang"]) {
      expect(types).toContain(required);
    }
    for (const unsupported of ["github", "generic", "oci", "rpm"]) {
      expect(types).not.toContain(unsupported);
    }
  });
});

// New upstream types should not fail these; only renamed or removed targets should.
describe("hand-written tables against the snapshot", () => {
  const purlTypes = Object.keys(REGISTRY_URLS_BY_PURL_TYPE);

  it("aliases and vendors point at purl_types the API serves", () => {
    const targets = [
      ...Object.values(PURL_TYPE_ALIASES),
      ...Object.values(VENDOR_TO_PURL_TYPE).flatMap((vendors) => Object.values(vendors)),
      ...Object.keys(DEFAULT_REPOSITORY_URLS),
    ];
    for (const target of targets) expect(purlTypes).toContain(target);
  });

  it("overrides point at registries the API serves without a default", () => {
    for (const [type, registry] of Object.entries(REGISTRY_OVERRIDES)) {
      expect(purlTypes).toContain(type);
      // If this fails because the API gained a default, the override may be removable.
      if (registry === null) continue;
      expect(Object.keys(REGISTRY_URLS_BY_PURL_TYPE[type] ?? {})).toContain(registry);
      expect(DEFAULT_REGISTRY_BY_PURL_TYPE).not.toHaveProperty(type);
    }
  });
});

describe("prototype keys", () => {
  // `constructor` is a valid PURL type per the spec grammar, and a bare index lookup
  // returned the Object constructor -- truthy, typed string, interpolated into a URL.
  it("does not resolve Object.prototype members as registries", () => {
    expect(purlToRegistry(parsePurl("pkg:constructor/foo"))).toBeNull();
  });
});
