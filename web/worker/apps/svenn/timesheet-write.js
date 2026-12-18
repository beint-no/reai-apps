// @ts-check
import { DurableObject } from 'cloudflare:workers';
import { HttpError } from '../../lib/http.js';
import { reaiRequest } from '../../lib/reai.js';

/** @typedef {{ employeeId: number, projectId: number | null, date: string, hours: number, comment: string }} Entry */
/** @typedef {{ fingerprint: string, saved: boolean }} Attempt */

/** @param {unknown[]} parts */
export async function digest(parts) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex();
}

/** @extends {DurableObject<import('../../lib/types.d.ts').Env>} */
export class SvennTimesheetWrite extends DurableObject {
  /**
   * A single ReAI write is allowed for each tenant and source day. If the response
   * is lost, only a matching entry read back from ReAI can confirm the write.
   * @param {{ token: string, tenantId: number }} auth
   * @param {string} reference
   * @param {Entry} entry
   * @returns {Promise<'logged' | 'already logged' | 'changed' | 'legacy' | 'pending' | { error: string, status: number }>}
   */
  async log(auth, reference, entry) {
    const fingerprint = await digest([entry.employeeId, entry.projectId, entry.date, entry.hours]);
    const prior = await this.ctx.storage.transaction(async (storage) => {
      const current = /** @type {Attempt | undefined} */ (await storage.get('attempt'));
      if (!current) await storage.put('attempt', { fingerprint, saved: false });
      return current;
    });
    if (prior?.fingerprint && prior.fingerprint !== fingerprint) return 'changed';
    if (prior?.saved) return 'already logged';
    let attempted = false;
    try {
      const existing = /** @type {{ comment: string | null, hours: number, projectId?: number | null }[]} */ (await reaiRequest(this.env, '/api/timesheets', {
        ...auth, query: { employeeId: String(entry.employeeId), startDate: entry.date, endDate: entry.date },
      }));
      const marker = `[Svenn ${reference}]`;
      const imported = existing.find((item) => item.comment?.startsWith(marker));
      if (imported) {
        if (imported.hours !== entry.hours || (imported.projectId ?? null) !== entry.projectId) return 'changed';
        await this.ctx.storage.put('attempt', { fingerprint, saved: true });
        return 'already logged';
      }
      if (prior) return 'pending';
      if (existing.some((item) => item.comment?.startsWith('[Svenn]') && (item.projectId ?? null) === entry.projectId)) {
        await this.ctx.storage.delete('attempt');
        return 'legacy';
      }
      attempted = true;
      await reaiRequest(this.env, '/api/timesheets', { ...auth, method: 'POST', body: entry });
      await this.ctx.storage.put('attempt', { fingerprint, saved: true });
      return 'logged';
    } catch (error) {
      const rejected = error instanceof HttpError && error.status < 500;
      if (!prior && (!attempted || rejected)) await this.ctx.storage.delete('attempt');
      if (rejected) return { error: error.message, status: error.status };
      return 'pending';
    }
  }
}
