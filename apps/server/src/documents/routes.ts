import { createHash } from 'node:crypto';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  DraftDocumentSchema,
  PdfCheckSchema,
  maxPdfBytes,
  type DocumentPdf,
  type DraftDocument,
} from '@jsa/shared';
import type { Pool } from 'pg';
import Type from 'typebox';
import { loadDraftState } from '../drafts/load.ts';
import { httpError } from '../http-error.ts';
import { loadFactState } from '../matching/check.ts';
import { loadProfile } from '../profile/routes.ts';
import {
  documentBlocks,
  documentFileName,
  documentMissing,
  documentPieces,
} from '../rules/document.ts';
import { hasSparseLastPage, pdfTextProblems } from '../rules/pdf.ts';
import { looksLikePdf, readPdf } from './pdf.ts';

// The finished document of a draft and the PDFs of it (T08). The user prints the document page
// to PDF in the browser and uploads the file; the app keeps it only if its text is the document's
// text as it is now (rules/pdf.ts), with the statement versions it was built from.

const IdParamsSchema = Type.Object({ id: Type.String({ format: 'uuid' }) });

interface PdfRow {
  id: string;
  created_at: Date;
  file_name: string;
  pages: number;
  sparse_last_page: boolean;
  bytes: number;
  body_sha256: string;
  text: string;
  contact_links_sha256: string | null;
}

const pdfColumns = `id, created_at, file_name, pages, sparse_last_page, octet_length(body) as bytes, body_sha256,
   text, contact_links_sha256`;

const toPdf = (row: PdfRow, text: string, linksHash: string | null): DocumentPdf => ({
  id: row.id,
  createdAt: row.created_at.toISOString(),
  fileName: `${row.file_name}.pdf`,
  pages: row.pages,
  sparseLastPage: row.sparse_last_page,
  bytes: row.bytes,
  sha256: row.body_sha256,
  current: row.text === text && row.contact_links_sha256 === linksHash,
});

/** A draft as its finished document, with what saving a PDF of it needs. */
async function documentState(pool: Pool, draftId: string) {
  const state = await loadDraftState(pool, draftId, await loadFactState(pool));
  if (!state) return undefined;
  const { stored, draft } = state;
  const profile = await loadProfile(pool);
  const blocks = documentBlocks(draft, profile, stored.documentTemplateVersion);
  const pieces = documentPieces(blocks);
  const text = pieces.join('\n');
  // Compact labels keep the same text when the destination changes.
  const links = blocks.find((block) => block.type === 'contact')?.items.map((item) => item.href);
  const linksHash =
    stored.documentTemplateVersion === 2
      ? createHash('sha256')
          .update(JSON.stringify(links ?? []))
          .digest('hex')
      : null;
  const { rows } = await pool.query<PdfRow>(
    `select ${pdfColumns} from document_pdf where artifact_id = $1 order by created_at desc`,
    [draftId],
  );
  const document: DraftDocument = {
    draftId,
    kind: draft.kind,
    language: draft.language,
    jobId: draft.jobId,
    title: draft.title,
    company: draft.company,
    fileName: documentFileName(draft.kind, draft, profile, draft.language),
    blocks,
    missing: documentMissing(draft, profile),
    outdated: draft.outdated,
    pdfs: rows.map((row) => toPdf(row, text, linksHash)),
  };
  const edits = new Map(stored.statements.map((s) => [s.id, s.edit?.id ?? null]));
  const inDocument = draft.statements
    .filter((s) => s.inDocument)
    .map((s) => ({ claim: s.id, edit: edits.get(s.id) ?? null }));
  return { document, pieces, text, linksHash, inDocument, pdfRows: rows };
}

/** The newest kept PDF that matches the draft's current document, if there is one. */
export async function currentPdf(pool: Pool, draftId: string) {
  const state = await documentState(pool, draftId);
  const pdf = state?.document.pdfs.find((p) => p.current);
  return pdf ? { id: pdf.id, fileName: pdf.fileName } : null;
}

/** A Content-Disposition header that keeps the name's accents for browsers that read them. */
export function attachment(fileName: string): string {
  const plain = fileName
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/["\\]/g, '');
  return `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export const documentRoutes: FastifyPluginAsyncTypebox<{ pool: Pool }> = async (app, { pool }) => {
  // Only for the upload below: a PDF is the request body as is.
  app.addContentTypeParser(
    'application/pdf',
    { parseAs: 'buffer', bodyLimit: maxPdfBytes },
    (_request, body, done) => done(null, body),
  );

  app.get(
    '/drafts/:id/document',
    { schema: { params: IdParamsSchema, response: { 200: DraftDocumentSchema } } },
    async (request) => {
      const state = await documentState(pool, request.params.id);
      if (!state) throw httpError(404, 'There is no such draft.');
      return state.document;
    },
  );

  app.post(
    '/drafts/:id/pdfs',
    {
      bodyLimit: maxPdfBytes,
      schema: { params: IdParamsSchema, response: { 200: PdfCheckSchema, 201: PdfCheckSchema } },
    },
    async (request, reply) => {
      const bytes = request.body;
      if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
        throw httpError(400, 'Upload the PDF file as the request body.');
      }
      if (!looksLikePdf(bytes)) throw httpError(400, 'This file is not a PDF.');
      const state = await documentState(pool, request.params.id);
      if (!state) throw httpError(404, 'There is no such draft.');
      if (state.document.missing.length) throw httpError(409, state.document.missing.join(' '));

      const { text, linksHash } = state;
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const kept = state.pdfRows.find((pdf) => pdf.body_sha256 === sha256 && pdf.text === text);
      if (kept) return { pdf: toPdf(kept, text, linksHash), problems: [] };

      const read = await readPdf(bytes);
      if (!read.ok) throw httpError(400, read.reason);
      const problems = pdfTextProblems(state.pieces, read.pages);
      if (problems.length) return { pdf: null, problems };

      try {
        const { rows } = await pool.query<PdfRow>(
          `with new_pdf as (
             insert into document_pdf (artifact_id, body, file_name, pages, text, sparse_last_page,
               contact_links_sha256)
             values ($1, $2, $3, $4, $5, $6, $7)
             returning ${pdfColumns}, artifact_id
           ),
           statements as (
             insert into document_pdf_statement
               (document_pdf_id, artifact_id, artifact_claim_id, artifact_claim_edit_id)
             select new_pdf.id, new_pdf.artifact_id, s.claim, s.edit
             from new_pdf, jsonb_to_recordset($8::jsonb) as s(claim uuid, edit uuid)
           )
           select * from new_pdf`,
          [
            request.params.id,
            bytes,
            state.document.fileName,
            read.pages.length,
            text,
            hasSparseLastPage(read.pages),
            linksHash,
            JSON.stringify(state.inDocument),
          ],
        );
        return reply.code(201).send({ pdf: toPdf(rows[0]!, text, linksHash), problems: [] });
      } catch (error) {
        // The same file, kept by a request that ran at the same time or for an earlier version.
        if ((error as { code?: string }).code === '23505') {
          const { rows } = await pool.query<PdfRow>(
            `select ${pdfColumns} from document_pdf where artifact_id = $1 and body_sha256 = $2`,
            [request.params.id, sha256],
          );
          const same = rows[0];
          if (same?.text === text) return { pdf: toPdf(same, text, linksHash), problems: [] };
          throw httpError(409, 'The app already has this PDF. Reload the page.');
        }
        throw error;
      }
    },
  );

  app.get('/document-pdfs/:id', { schema: { params: IdParamsSchema } }, async (request, reply) => {
    const { rows } = await pool.query<{ body: Buffer; file_name: string }>(
      'select body, file_name from document_pdf where id = $1',
      [request.params.id],
    );
    const pdf = rows[0];
    if (!pdf) throw httpError(404, 'There is no such PDF.');
    return reply
      .type('application/pdf')
      .header('content-disposition', attachment(`${pdf.file_name}.pdf`))
      .header('cache-control', 'private, no-store')
      .header('x-content-type-options', 'nosniff')
      .send(pdf.body);
  });
};
