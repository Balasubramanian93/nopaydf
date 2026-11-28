// Minimal, lossless PDF content-stream parser.
//
// Every operation keeps the byte span it came from, so a stream can be written
// back byte-for-byte except for the operations a caller replaces.

export type Operand =
  | { t: "num"; v: number }
  | { t: "name"; v: string }
  | { t: "str"; v: Uint8Array }
  | { t: "arr"; v: Operand[] }
  | { t: "dict"; v: Map<string, Operand> }
  | { t: "bool"; v: boolean }
  | { t: "null" };

export interface Op {
  op: string;
  args: Operand[];
  start: number;
  end: number;
}

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

export function parseContent(data: Uint8Array): Op[] {
  const ops: Op[] = [];
  let pos = 0;
  let args: Operand[] = [];
  let opStart = -1;
  const n = data.length;

  const skipWs = () => {
    while (pos < n) {
      const c = data[pos]!;
      if (WS.has(c)) pos++;
      else if (c === 0x25) {
        while (pos < n && data[pos] !== 0x0a && data[pos] !== 0x0d) pos++;
      } else break;
    }
  };

  const readName = (): string => {
    pos++; // '/'
    let s = "";
    while (pos < n && !WS.has(data[pos]!) && !DELIM.has(data[pos]!)) {
      if (data[pos] === 0x23 && pos + 2 < n) {
        s += String.fromCharCode(parseInt(String.fromCharCode(data[pos + 1]!, data[pos + 2]!), 16));
        pos += 3;
      } else s += String.fromCharCode(data[pos++]!);
    }
    return s;
  };

  const readLiteral = (): Uint8Array => {
    pos++; // '('
    const out: number[] = [];
    let depth = 1;
    while (pos < n) {
      const c = data[pos++]!;
      if (c === 0x5c) {
        const e = data[pos++]!;
        const map: Record<number, number> = {
          0x6e: 10,
          0x72: 13,
          0x74: 9,
          0x62: 8,
          0x66: 12,
          0x28: 0x28,
          0x29: 0x29,
          0x5c: 0x5c,
        };
        if (map[e] !== undefined) out.push(map[e]!);
        else if (e >= 0x30 && e <= 0x37) {
          let v = e - 0x30;
          for (let k = 0; k < 2 && data[pos]! >= 0x30 && data[pos]! <= 0x37; k++)
            v = v * 8 + (data[pos++]! - 0x30);
          out.push(v & 0xff);
        } else if (e === 0x0d) {
          if (data[pos] === 0x0a) pos++;
        } else if (e !== 0x0a) out.push(e);
      } else if (c === 0x28) {
        depth++;
        out.push(c);
      } else if (c === 0x29) {
        if (--depth === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return Uint8Array.from(out);
  };

  const readHex = (): Uint8Array => {
    pos++; // '<'
    let hex = "";
    while (pos < n && data[pos] !== 0x3e) {
      const c = data[pos++]!;
      if (!WS.has(c)) hex += String.fromCharCode(c);
    }
    pos++; // '>'
    if (hex.length % 2) hex += "0";
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  };

  const readRegular = (): string => {
    let s = "";
    while (pos < n && !WS.has(data[pos]!) && !DELIM.has(data[pos]!))
      s += String.fromCharCode(data[pos++]!);
    return s;
  };

  const readObject = (): Operand | { kw: string } => {
    skipWs();
    const c = data[pos]!;
    if (c === 0x2f) return { t: "name", v: readName() };
    if (c === 0x28) return { t: "str", v: readLiteral() };
    if (c === 0x3c) {
      if (data[pos + 1] === 0x3c) {
        pos += 2;
        const m = new Map<string, Operand>();
        for (;;) {
          skipWs();
          if (pos >= n) break;
          if (data[pos] === 0x3e && data[pos + 1] === 0x3e) {
            pos += 2;
            break;
          }
          const k = readObject();
          const v = readObject();
          if ("t" in k && k.t === "name" && "t" in v) m.set(k.v, v);
        }
        return { t: "dict", v: m };
      }
      return { t: "str", v: readHex() };
    }
    if (c === 0x5b) {
      pos++;
      const arr: Operand[] = [];
      for (;;) {
        skipWs();
        if (pos >= n) break;
        if (data[pos] === 0x5d) {
          pos++;
          break;
        }
        const o = readObject();
        if ("t" in o) arr.push(o);
        else if (o.kw === "") pos++; // stray delimiter
      }
      return { t: "arr", v: arr };
    }
    if (c === 0x5d || c === 0x3e || c === 0x29 || c === 0x7b || c === 0x7d) {
      pos++;
      return { kw: "" };
    }
    const tok = readRegular();
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok)) return { t: "num", v: parseFloat(tok) };
    if (tok === "true" || tok === "false") return { t: "bool", v: tok === "true" };
    if (tok === "null") return { t: "null" };
    return { kw: tok };
  };

  while (pos < n) {
    skipWs();
    if (pos >= n) break;
    if (opStart < 0) opStart = pos;
    const o = readObject();
    if ("t" in o) {
      args.push(o);
      continue;
    }
    if (o.kw === "") continue;
    if (o.kw === "BI") {
      // Inline image: dictionary until ID, then binary data until EI.
      const dict = new Map<string, Operand>();
      for (;;) {
        skipWs();
        if (pos >= n) break;
        const save = pos;
        const k = readObject();
        if (!("t" in k) && k.kw === "ID") break;
        if (!("t" in k)) {
          pos = save + 1;
          continue;
        }
        const v = readObject();
        if (k.t === "name" && "t" in v) dict.set(k.v, v);
      }
      if (WS.has(data[pos]!)) pos++;
      // Find "EI" surrounded by whitespace.
      let e = pos;
      while (e < n - 1) {
        if (
          data[e] === 0x45 &&
          data[e + 1] === 0x49 &&
          WS.has(data[e - 1] ?? 0x20) &&
          (e + 2 >= n || WS.has(data[e + 2]!))
        )
          break;
        e++;
      }
      pos = Math.min(n, e + 2);
      ops.push({ op: "BI", args: [{ t: "dict", v: dict }], start: opStart, end: pos });
      args = [];
      opStart = -1;
      continue;
    }
    ops.push({ op: o.kw, args, start: opStart, end: pos });
    args = [];
    opStart = -1;
  }
  return ops;
}

// ---------- writing ----------

const fmt = (v: number) => {
  if (Number.isInteger(v)) return String(v);
  const s = v.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
};
const hex = (b: Uint8Array) =>
  "<" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("") + ">";

export function writeOperand(o: Operand): string {
  switch (o.t) {
    case "num":
      return fmt(o.v);
    case "name":
      return (
        "/" +
        o.v.replace(
          /[^!-~]|[#()<>[\]{}/%]/g,
          (c) => "#" + c.charCodeAt(0).toString(16).padStart(2, "0"),
        )
      );
    case "str":
      return hex(o.v);
    case "arr":
      return "[" + o.v.map(writeOperand).join(" ") + "]";
    case "dict":
      return (
        "<<" +
        [...o.v]
          .map(([k, v]) => `${writeOperand({ t: "name", v: k })} ${writeOperand(v)}`)
          .join(" ") +
        ">>"
      );
    case "bool":
      return o.v ? "true" : "false";
    case "null":
      return "null";
  }
}

/**
 * Rebuild a stream: original bytes for every op, except those in `replace`
 * (op index -> replacement text, "" to drop the op).
 */
export function rebuild(data: Uint8Array, ops: Op[], replace: Map<number, string>): Uint8Array {
  if (!replace.size) return data;
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let last = 0;
  ops.forEach((op, i) => {
    const r = replace.get(i);
    if (r === undefined) return;
    parts.push(data.subarray(last, op.start));
    parts.push(enc.encode(r ? `${r}\n` : "\n"));
    last = op.end;
  });
  parts.push(data.subarray(last));
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}
