"use client";

import { useEffect, useState } from "react";
import { Week1Test } from "@/components/app/Week1Test";
import { week1VersionFrom, type Week1Version } from "@/lib/week1";

/**
 * The Week 1 test page. One address, with a switch between the two handle registries:
 * the registry in use (`update` renames a handle) and the first one (`update` forwards payments).
 * It opens on the registry in use. ?registry=1 in the address opens the first one, so a link can point at either.
 */
export default function Week1TestPage() {
  const [version, setVersion] = useState<Week1Version>(2);
  useEffect(() => { setVersion(week1VersionFrom(new URLSearchParams(window.location.search).get("registry"))); }, []);

  function choose(v: Week1Version) {
    setVersion(v);
    // Keep the choice in the address, without leaving the page or losing a post id that is already there.
    const url = new URL(window.location.href);
    if (v === 2) url.searchParams.delete("registry"); else url.searchParams.set("registry", "1");
    window.history.replaceState(null, "", url);
  }

  // The key makes each registry start with its own empty form: what was typed for one is not carried to the other.
  return <Week1Test key={version} version={version} onVersion={choose} />;
}
