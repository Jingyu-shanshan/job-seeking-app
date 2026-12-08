import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  latestMatches,
  loadCurrentRequirements,
  matchChanges,
  verifiedRequirements,
  type FactState,
  type LatestMatch,
  type RequirementRow,
} from '../matching/check.ts';
import type { DraftInputHashes } from '../rules/draft.ts';

const hash = (items: readonly unknown[]) =>
  items.length ? createHash('sha256').update(JSON.stringify(items)).digest('hex') : '';

export async function loadDraftContext(
  pool: Pool | PoolClient,
  snapshotId: string,
  jobText: string,
) {
  const requirements = verifiedRequirements(
    await loadCurrentRequirements(pool, snapshotId),
    jobText,
  );
  const match = requirements.length
    ? (await latestMatches(pool, [snapshotId])).get(snapshotId)
    : undefined;
  return { requirements, match };
}

export function draftInputs(
  requirements: readonly RequirementRow[],
  facts: FactState,
  match: LatestMatch | undefined,
) {
  const factRefs = new Map(facts.citable.map((fact, i) => [fact.versionId, `F${i + 1}`]));
  const currentMatch =
    match && matchChanges(match, facts, requirements).length === 0 ? match : null;
  const structured = requirements.map((r, i) => ({
    ref: `R${i + 1}`,
    kind: r.kind,
    text: r.body,
    quote: r.quote,
  }));
  const links = requirements.flatMap((r, i) => {
    const ids = currentMatch?.requirements.get(r.id)?.factVersionIds ?? [];
    const permitted = ids.filter((id) => factRefs.has(id));
    return permitted.length ? [{ requirement: structured[i]!.ref, ids: permitted }] : [];
  });
  const hashes: DraftInputHashes = {
    requirementsHash: hash(structured),
    matchEvidenceHash: hash(links),
  };
  return {
    hashes,
    request: {
      requirements: structured,
      matchEvidence: links.map(({ requirement, ids }) => ({
        requirement,
        facts: ids.map((id) => factRefs.get(id)!),
      })),
    },
  };
}
