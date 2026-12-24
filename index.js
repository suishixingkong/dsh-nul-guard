/**
 * dsh-nul-guard host plugin.
 *
 * - Sanitizes future tool results in `tools/post-execute`.
 * - Sanitizes user messages before they enter a step in `agent/pre-step`.
 * - On load, repairs poisoned live tool/result surface nodes by appending the
 *   canonical single-node surface replacement. The append-only log is never
 *   rewritten.
 */

import {
  buildToolResultReplacement,
  sanitizePostToolDecision,
  sanitizePreStepDecision,
} from './src/sanitize.js'

export const name = 'dsh-nul-guard'
export const inject = ['tools', 'sessions']

/**
 * Append sanitized replacements for current model-visible tool/result nodes
 * whose text content still contains U+0000. Idempotent: clean sessions and a
 * second pass append nothing.
 *
 * @param {any} ctx
 * @param {{ logger?: Pick<Console, 'warn' | 'info'> }} [options]
 * @returns {number} number of replacement events appended
 */
export function repairLiveSessions(ctx, { logger = console } = {}) {
  let repaired = 0
  let sessions = []
  try {
    sessions = ctx?.sessions?.list?.() ?? []
  } catch (error) {
    logger.warn?.(`[dsh-nul-guard] cannot list live sessions: ${error?.message ?? String(error)}`)
    return repaired
  }

  for (const session of sessions) {
    let nodes
    try {
      nodes = [...session.surface.nodes]
    } catch (error) {
      logger.warn?.(`[dsh-nul-guard] cannot read surface for ${session?.id}: ${error?.message ?? String(error)}`)
      continue
    }
    for (const seq of nodes) {
      // An earlier append may have changed the surface; verify each endpoint
      // immediately before replacing it.
      if (!session.surface.nodes.includes(seq)) continue
      let event
      try {
        event = session.snapshotEvents(seq, seq + 1)[0]
      } catch (error) {
        logger.warn?.(`[dsh-nul-guard] cannot read ${session?.id} seq=${seq}: ${error?.message ?? String(error)}`)
        continue
      }
      const replacement = buildToolResultReplacement(event)
      if (replacement === undefined) continue
      try {
        session.append('tool/result', replacement.data, {
          surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq },
          sourceEventSeqs: replacement.sourceEventSeqs,
        })
        repaired += 1
        logger.info?.(`[dsh-nul-guard] replaced poisoned tool/result seq=${seq} in ${session.id}`)
      } catch (error) {
        logger.warn?.(`[dsh-nul-guard] replacement failed for ${session?.id} seq=${seq}: ${error?.message ?? String(error)}`)
      }
    }
  }
  return repaired
}

/**
 * Cordis plugin entry.
 *
 * @param {any} ctx
 */
export function apply(ctx) {
  ctx.on('tools/post-execute', async (_exec, result, next) => {
    const decision = await next()
    return sanitizePostToolDecision(decision, result)
  })

  ctx.on('agent/pre-step', async (_payload, next) => {
    const decision = await next()
    return sanitizePreStepDecision(decision)
  })

  try {
    repairLiveSessions(ctx)
  } catch (error) {
    console.warn(`[dsh-nul-guard] live repair pass failed: ${error?.message ?? String(error)}`)
  }
}
