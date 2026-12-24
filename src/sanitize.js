/**
 * Pure U+0000 sanitizers for model-visible text.
 *
 * Only NUL is removed. Other control characters (including ANSI escapes in
 * terminal output) and every non-content message field, such as source scope
 * identifiers, are preserved.
 */

const NUL = '\u0000'

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function hasNul(value) {
  return typeof value === 'string' && value.includes(NUL)
}

/**
 * @param {string} text
 * @returns {string}
 */
export function stripNul(text) {
  return hasNul(text) ? text.replaceAll(NUL, '') : text
}

/**
 * Return sanitized text content blocks without mutating the input.
 * Non-text blocks and all other fields are preserved by reference.
 *
 * @param {unknown} content
 * @returns {{ content: unknown, changed: boolean }}
 */
export function sanitizeContentBlocks(content) {
  if (!Array.isArray(content)) return { content, changed: false }
  let changed = false
  const clean = content.map((block) => {
    if (block === null || typeof block !== 'object') return block
    if (block.type !== 'text' || !hasNul(block.text)) return block
    changed = true
    return { ...block, text: stripNul(block.text) }
  })
  return changed ? { content: clean, changed: true } : { content, changed: false }
}

/**
 * Sanitize a message's content text blocks only. Its source, id, role and all
 * metadata stay untouched.
 *
 * @param {unknown} message
 * @returns {{ message: unknown, changed: boolean }}
 */
export function sanitizeMessageContent(message) {
  if (message === null || typeof message !== 'object') return { message, changed: false }
  const result = sanitizeContentBlocks(message.content)
  if (!result.changed) return { message, changed: false }
  return { message: { ...message, content: result.content }, changed: true }
}

/**
 * @param {unknown} messages
 * @returns {{ messages: unknown, changed: boolean }}
 */
export function sanitizeMessages(messages) {
  if (!Array.isArray(messages)) return { messages, changed: false }
  let changed = false
  const clean = messages.map((message) => {
    const result = sanitizeMessageContent(message)
    if (result.changed) changed = true
    return result.message
  })
  return changed ? { messages: clean, changed: true } : { messages, changed: false }
}

/**
 * Sanitize an `agent/pre-step` waterfall decision.
 *
 * @param {unknown} decision
 * @returns {unknown}
 */
export function sanitizePreStepDecision(decision) {
  if (decision === null || typeof decision !== 'object' || decision.kind !== 'enter') return decision
  const result = sanitizeMessages(decision.messages)
  if (!result.changed) return decision
  return { ...decision, messages: result.messages }
}

/**
 * Sanitize an accepted `tools/post-execute` waterfall decision. Both explicit
 * replacement content and content inherited from the raw result are covered,
 * as are model-visible `additionalContexts` messages.
 *
 * @param {unknown} decision
 * @param {unknown} result
 * @returns {unknown}
 */
export function sanitizePostToolDecision(decision, result) {
  if (decision === null || typeof decision !== 'object' || decision.kind !== 'accept') return decision

  const rawContent = decision.content ?? result?.content
  const contentResult = sanitizeContentBlocks(rawContent)
  const contextsResult = sanitizeMessages(decision.additionalContexts)

  if (!contentResult.changed && !contextsResult.changed) return decision
  return {
    ...decision,
    ...(contentResult.changed ? { content: contentResult.content } : {}),
    ...(contextsResult.changed ? { additionalContexts: contextsResult.messages } : {}),
  }
}

/**
 * Build the replacement payload for one current tool/result event. The
 * canonical storage surface allows tool/result replacements to change only
 * `data.message.content`, so every other field is copied unchanged.
 *
 * @param {any} event
 * @returns {{ data: any, sourceEventSeqs: number[] } | undefined}
 */
export function buildToolResultReplacement(event) {
  if (event?.type !== 'tool/result') return undefined
  const result = sanitizeContentBlocks(event.data?.message?.content)
  if (!result.changed) return undefined
  return {
    data: {
      ...event.data,
      message: { ...event.data.message, content: result.content },
    },
    sourceEventSeqs: [event.seq],
  }
}
