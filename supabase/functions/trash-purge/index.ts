import { createClient } from 'npm:@supabase/supabase-js@2';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8' },
});

function secretEq(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const expectedSecret = (Deno.env.get('TRASH_PURGE_SECRET') ?? '').trim();
  const providedSecret = (req.headers.get('x-trash-secret') ?? '').trim();
  if (!expectedSecret || !secretEq(providedSecret, expectedSecret)) {
    return json({ error: 'forbidden' }, 403);
  }

  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return json({ error: 'Supabase environment is missing' }, 500);

  const supabase = createClient(url, key, { auth: { persistSession: false } });

  // Purge DB rows FIRST (row-by-row, skipping ON DELETE RESTRICT rows) so physical
  // Storage files are removed ONLY for jobs that were actually deleted from the DB.
  const { data, error } = await supabase.rpc('trash_purge_due');
  if (error) return json({ error: error.message }, 500);

  const purgedPaths: string[] = Array.isArray(data?.purged_photo_paths)
    ? data.purged_photo_paths.filter((p: unknown): p is string => typeof p === 'string' && p.length > 0)
    : [];
  for (let i = 0; i < purgedPaths.length; i += 100) {
    const { error: removeError } = await supabase.storage.from('job-photos').remove(purgedPaths.slice(i, i + 100));
    if (removeError) return json({ ...data, filesRemoved: i, error: removeError.message }, 500);
  }

  const { data: orphanPhotos, error: orphanError } = await supabase.rpc('order_result_photo_orphans');
  if (orphanError && orphanError.code !== 'PGRST202') {
    return json({ ...data, filesRemoved: purgedPaths.length, error: orphanError.message }, 500);
  }
  const orphanPaths: string[] = orphanPhotos ?? [];
  for (let i = 0; i < orphanPaths.length; i += 100) {
    const { error: removeError } = await supabase.storage.from('order-result-photos').remove(orphanPaths.slice(i, i + 100));
    if (removeError) {
      return json({ ...data, filesRemoved: purgedPaths.length, workPhotosRemoved: i, error: removeError.message }, 500);
    }
  }

  const { data: commentOrphans, error: commentOrphanError } = await supabase.rpc('comment_file_orphans');
  if (commentOrphanError && commentOrphanError.code !== 'PGRST202') {
    return json({
      ...data,
      filesRemoved: purgedPaths.length,
      workPhotosRemoved: orphanPaths.length,
      error: commentOrphanError.message,
    }, 500);
  }
  const commentPaths: string[] = commentOrphans ?? [];
  for (let i = 0; i < commentPaths.length; i += 100) {
    const { error: removeError } = await supabase.storage.from('comment-files').remove(commentPaths.slice(i, i + 100));
    if (removeError) {
      return json({
        ...data,
        filesRemoved: purgedPaths.length,
        workPhotosRemoved: orphanPaths.length,
        commentFilesRemoved: i,
        error: removeError.message,
      }, 500);
    }
  }

  return json({
    ...data,
    filesRemoved: purgedPaths.length,
    workPhotosRemoved: orphanPaths.length,
    commentFilesRemoved: commentPaths.length,
  });
});
