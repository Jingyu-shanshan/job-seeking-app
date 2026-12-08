-- Up Migration

-- Empty means that section of the request supplied no structured input, including legacy drafts.
alter table artifact
  add column requirements_hash text not null default ''
    check (requirements_hash = '' or requirements_hash ~ '^[0-9a-f]{64}$'),
  add column match_evidence_hash text not null default ''
    check (match_evidence_hash = '' or match_evidence_hash ~ '^[0-9a-f]{64}$');

-- Down Migration

alter table artifact drop column match_evidence_hash, drop column requirements_hash;
