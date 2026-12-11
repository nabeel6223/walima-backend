import { UploadError } from './media.js';
export function validateGuest(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const relation = body?.relation == null ? '' : typeof body.relation === 'string' ? body.relation.trim() : null;
  if (!name || name.length > 100 || /[\x00-\x1f\x7f]/.test(name)) throw new UploadError(400, 'Please enter your name (up to 100 characters).');
  if (relation === null || relation.length > 120 || /[\x00-\x1f\x7f]/.test(relation)) throw new UploadError(400, 'Keep your relation to Nabeel under 120 characters, or leave it empty.');
  return { name, relation };
}
