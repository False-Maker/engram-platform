import { describe, expect, it } from "vitest";

import { getRuntimePackageSpecs } from "../playwright-runtime.js";

describe("playwright-runtime", () => {
  it("keeps a minimal manifest for Linux Chromium runtime libraries", () => {
    expect(getRuntimePackageSpecs()).toEqual([
      {
        packageName: "libnspr4",
        url: "http://archive.ubuntu.com/ubuntu/pool/main/n/nspr/libnspr4_4.35-1.1build1_amd64.deb"
      },
      {
        packageName: "libnss3",
        url: "http://archive.ubuntu.com/ubuntu/pool/main/n/nss/libnss3_3.98-1ubuntu0.1_amd64.deb"
      },
      {
        packageName: "libasound2t64",
        url: "http://archive.ubuntu.com/ubuntu/pool/main/a/alsa-lib/libasound2t64_1.2.11-1ubuntu0.2_amd64.deb"
      }
    ]);
  });
});
