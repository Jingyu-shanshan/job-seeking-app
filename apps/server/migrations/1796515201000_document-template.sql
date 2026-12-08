-- Up Migration

-- Keep the display text for every existing draft, including ones with no saved PDF.
alter table artifact add column document_template_version smallint not null default 1
  check (document_template_version in (1, 2));

alter table document_pdf
  add column sparse_last_page boolean not null default false,
  add column contact_links_sha256 text check (contact_links_sha256 ~ '^[0-9a-f]{64}$');

-- Down Migration

alter table document_pdf drop column sparse_last_page, drop column contact_links_sha256;
alter table artifact drop column document_template_version;
