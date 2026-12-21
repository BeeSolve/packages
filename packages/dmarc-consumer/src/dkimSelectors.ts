import { dmarcRecordSchema } from "@beesolve/dmarc-parser";
import * as v from "valibot";

// Signatures by other domains (e.g. the extra `amazonses.com` one SES adds) publish their keys
// under their own domain, so checking them under the report domain flags them as missing.
export function ownDkimSelectors(props: {
  readonly domain: string;
  readonly records: ReadonlyArray<unknown>;
}): Set<string> {
  const domain = props.domain.toLowerCase();
  const selectors = new Set<string>();

  for (const rawRecord of props.records) {
    const parsed = v.safeParse(dmarcRecordSchema, rawRecord);
    if (!parsed.success) continue;

    for (const dkimResult of parsed.output.authResults.dkim) {
      if (dkimResult.selector == null || dkimResult.selector === "") continue;
      if (dkimResult.domain.toLowerCase() !== domain) continue;
      selectors.add(dkimResult.selector);
    }
  }

  return selectors;
}
