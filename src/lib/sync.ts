import { q } from './db';

/** Live progress of the file upload and of document → policy linking, read straight from the database. */
export async function getSyncStatus() {
  // the local DB has document_uploads (written by push:files); the hosted DB only has documents.in_storage
  const [{ local }] = await q<{ local: boolean }>(`SELECT to_regclass('document_uploads') IS NOT NULL
    AND EXISTS (SELECT 1 FROM document_uploads) AS local`);
  const up = local ? `(d.in_storage OR EXISTS (SELECT 1 FROM document_uploads u WHERE u.file_path = d.file_path))` : 'd.in_storage';
  const storage = await q<{ status: string; files: number; bytes: number; up_files: number; up_bytes: number }>(`
    SELECT c.status, count(*)::int files, coalesce(sum(d.file_size), 0)::float8 bytes,
           count(*) FILTER (WHERE ${up})::int up_files, coalesce(sum(d.file_size) FILTER (WHERE ${up}), 0)::float8 up_bytes
      FROM documents d JOIN customers c ON c.lak_num = d.lak_num
     WHERE NOT d.is_deleted AND NOT c.is_deleted AND d.file_path IS NOT NULL
     GROUP BY c.status`);
  const [uploadActivity] = local ? await q<{ last: string | null; per_min: number }>(`
    SELECT max(uploaded_at)::text last, count(*) FILTER (WHERE uploaded_at > now() - interval '1 minute')::int per_min FROM document_uploads`)
    : [{ last: null, per_min: 0 }];

  const links = await q<{ source: string | null; n: number }>(`
    SELECT link_source source, count(*)::int n FROM documents WHERE NOT is_deleted GROUP BY 1`);
  const hasOcr = (await q<{ ok: boolean }>(`SELECT to_regclass('document_ocr') IS NOT NULL ok`))[0].ok;
  const ocr = hasOcr ? await q<{ status: string; eligible: number; done: number }>(`
    SELECT c.status, count(DISTINCT d.file_path)::int eligible,
           count(DISTINCT d.file_path) FILTER (WHERE o.file_path IS NOT NULL)::int done
      FROM documents d JOIN customers c ON c.lak_num = d.lak_num
      LEFT JOIN document_ocr o ON o.file_path = d.file_path AND o.numbers IS NOT NULL
     WHERE NOT d.is_deleted AND NOT c.is_deleted AND d.file_path ~* '\\.tiff?$'
       AND (d.link_source IS NULL OR d.link_source = 'ocr')
     GROUP BY c.status`) : [];
  const [ocrActivity] = hasOcr ? await q<{ last: string | null; per_min: number }>(`
    SELECT max(ran_at)::text last, count(*) FILTER (WHERE ran_at > now() - interval '1 minute')::int per_min FROM document_ocr`)
    : [{ last: null, per_min: 0 }];
  return { storage, uploadActivity, links, ocr, ocrActivity, at: new Date().toISOString() };
}
export type SyncStatus = Awaited<ReturnType<typeof getSyncStatus>>;
