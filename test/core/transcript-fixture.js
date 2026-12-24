'use strict';
// Builds fake session transcripts (jsonl) for the transcript tests: records with uuid and parentUuid in the shape the CLI writes,
// one content block per assistant record. Pure data, no file access (the caller writes the lines under `.cache/`).
const SESSION = '00000000-0000-4000-8000-0000000000aa';

class Transcript {
  constructor({ start = Date.parse('2026-12-01T10:00:00.000Z') } = {}) {
    this.lines = [];
    this.n = 0;
    this.leaf = null;
    this.clock = start;
  }

  uuid() {
    this.n += 1;
    return `00000000-0000-4000-9000-${String(this.n).padStart(12, '0')}`;
  }

  /** Append a record (object); `parent` defaults to the newest record. Returns its uuid. */
  add(type, body, { parent = this.leaf, flags = {}, sidechain = false } = {}) {
    const uuid = this.uuid();
    this.clock += 1000;
    this.lines.push(JSON.stringify({
      parentUuid: parent, isSidechain: sidechain, userType: 'external', cwd: '/w/repo', sessionId: SESSION, version: '2.1.348', uuid,
      timestamp: new Date(this.clock).toISOString(), type, ...body, ...flags,
    }));
    if (!sidechain) this.leaf = uuid;
    return uuid;
  }

  /** A message the CLI took mid-turn: a `queued_command` attachment, in the CLI's key order (`attachment` before `type`, which the index reads). */
  midTurn(prompt, opts) {
    this.add('attachment', { attachment: { type: 'queued_command', commandMode: 'prompt', prompt, origin: { kind: 'human' } } }, opts);
    const { type, ...rest } = JSON.parse(this.lines.pop());
    this.lines.push(JSON.stringify({ ...rest, type }));
    return rest.uuid;
  }

  user(text, opts) {
    return this.add('user', { message: { role: 'user', content: text } }, opts);
  }

  text(text, opts) {
    return this.add('assistant', { message: { role: 'assistant', content: [{ type: 'text', text }] } }, opts);
  }

  thinking(text = 'hm', opts) {
    return this.add('assistant', { message: { role: 'assistant', content: [{ type: 'thinking', thinking: text }] } }, opts);
  }

  tool(name, input, opts) {
    const id = `toolu_${this.n + 1}`;
    const uuid = this.add('assistant', { message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } }, opts);
    return { id, uuid };
  }

  result(toolId, content, { extra = {}, isError = false, ...opts } = {}) {
    return this.add('user', { message: { role: 'user', content: [{ tool_use_id: toolId, type: 'tool_result', content, ...(isError ? { is_error: true } : {}) }] }, ...extra }, opts);
  }

  compact({ trigger = 'auto', pre = 168000, post } = {}) {
    return this.add('system', { subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger, preTokens: pre, ...(post === undefined ? {} : { postTokens: post }) } });
  }

  summary(text) {
    return this.add('user', { message: { role: 'user', content: text } }, { flags: { isCompactSummary: true } });
  }

  /** A line that is not a transcript record the reader knows, with no uuid. */
  raw(object) {
    this.lines.push(JSON.stringify(object));
  }

  text_() {
    return `${this.lines.join('\n')}\n`;
  }
}

module.exports = { Transcript, SESSION };
