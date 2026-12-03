// Guacamole wire protocol (guacd) encoding + streaming parser.
//
// An instruction is `"<len>.<value>,<len>.<value>,...;"` — the length prefix of
// each element is the number of UNICODE CODE POINTS, not UTF-16 code units, so
// "한" is 1 and a single emoji is 1 even though both are 2 UTF-16 units.

export interface GuacInstruction {
  opcode: string;
  args: string[];
  /** The exact substring this instruction occupies (for verbatim relaying). */
  raw: string;
}

/** Encode one element: `<code-point-length>.<value>`. */
function encodePart(value: string): string {
  return `${[...value].length}.${value}`;
}

export function encodeInstruction(opcode: string, ...args: string[]): string {
  return [encodePart(opcode), ...args.map(encodePart)].join(',') + ';';
}

export class GuacFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GuacFormatError';
  }
}

/**
 * String index just past `count` code points starting at `from`, or -1 when the
 * buffer ends first. Image blobs are megabytes of base64, so the common
 * no-surrogate case is a native slice scan instead of a per-character loop.
 */
function codePointEnd(s: string, from: number, count: number): number {
  let end = from + count;
  let scanned = from;
  while (end <= s.length) {
    let extra = 0;
    for (let k = scanned; k < end; k++) {
      const c = s.charCodeAt(k);
      if (c >= 0xd800 && c <= 0xdbff) extra++; // high surrogate: its pair is one code point
    }
    if (extra === 0) return end;
    scanned = end;
    end += extra;
  }
  return -1;
}

interface ParseAttempt {
  complete: boolean;
  /** String index just past the instruction (valid when complete). */
  next: number;
  instruction: GuacInstruction | null;
}

/**
 * Try to parse one instruction at `start`. Returns complete=false (without
 * throwing) when the buffer simply ends mid-instruction; throws on a FORMAT
 * error (bad length, missing '.', wrong separator).
 */
function tryParseOne(s: string, start: number): ParseAttempt {
  let i = start;
  const elements: string[] = [];
  for (;;) {
    let digits = '';
    while (i < s.length && s[i] >= '0' && s[i] <= '9') { digits += s[i]; i++; }
    if (i >= s.length) return { complete: false, next: start, instruction: null };
    if (digits.length === 0) throw new GuacFormatError(`expected element length at offset ${i}`);
    if (s[i] !== '.') throw new GuacFormatError(`expected '.' after element length at offset ${i}`);
    i++;
    const length = Number.parseInt(digits, 10);
    const end = codePointEnd(s, i, length);
    if (end < 0) return { complete: false, next: start, instruction: null };
    elements.push(s.slice(i, end));
    i = end;
    if (i >= s.length) return { complete: false, next: start, instruction: null };
    const sep = s[i];
    if (sep !== ',' && sep !== ';') {
      throw new GuacFormatError(`expected ',' or ';' at offset ${i}, found ${JSON.stringify(sep)}`);
    }
    i++;
    if (sep === ';') break;
  }
  return {
    complete: true,
    next: i,
    instruction: { opcode: elements[0], args: elements.slice(1), raw: s.slice(start, i) },
  };
}

/**
 * Streaming parser: accepts arbitrarily split string chunks and emits only
 * COMPLETE instructions. Handles chunks broken inside a length, a value, or a
 * multi-code-point character, several instructions per chunk, and throws on
 * malformed input.
 */
export class GuacParser {
  private buf = '';

  push(chunk: string): GuacInstruction[] {
    this.buf += chunk;
    const out: GuacInstruction[] = [];
    let pos = 0;
    try {
      while (pos < this.buf.length) {
        const attempt = tryParseOne(this.buf, pos);
        if (!attempt.complete || !attempt.instruction) break;
        out.push(attempt.instruction);
        pos = attempt.next;
      }
    } catch (e) {
      this.buf = '';
      throw e;
    }
    this.buf = this.buf.slice(pos);
    return out;
  }
}
