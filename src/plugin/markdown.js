import { splitText } from '../text-chunker.js';

export const REPORT_CHUNK_LENGTH = 3500;
const FENCE_OPENING = /^\s*(`{3,}(?=[^`]*$)|~{3,})/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_DIVIDER = /^\s*\|[\s|:-]+\|\s*$/;

function closesFence(line, fence) {
  const marker = line.trim();
  return marker.startsWith(fence) && [...marker].every((character) => character === fence[0]);
}

export function segmentMarkdown(text) {
  const segments = [];
  let lines = [];
  let fence;
  const flush = () => {
    if (lines.length) segments.push({ fence, lines });
    lines = [];
  };
  for (const line of text.split('\n').map((raw) => raw.replace(/\r+$/, ''))) {
    if (fence) {
      lines.push(line);
      if (closesFence(line, fence)) {
        flush();
        fence = undefined;
      }
      continue;
    }
    const opening = FENCE_OPENING.exec(line);
    if (opening) {
      flush();
      fence = opening[1];
    }
    lines.push(line);
  }
  if (fence && !(lines.length > 1 && closesFence(lines.at(-1), fence))) lines.push(fence);
  flush();
  return segments;
}

function tidyProse(lines) {
  return lines
    .map((line) => line.replace(/^(\s*)\*\s+(?!\*)/, '$1- '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
}

export function toLarkMarkdown(text) {
  return segmentMarkdown(text)
    .map(({ fence, lines }) => (fence ? lines.join('\n') : tidyProse(lines)))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function splitOversizedProse(block, size) {
  const lines = block.split('\n');
  const headerIndex = lines.findIndex((line, index) => TABLE_ROW.test(line) && TABLE_DIVIDER.test(lines[index + 1] ?? ''));
  if (headerIndex < 0 || headerIndex + 2 >= lines.length) return splitText(block, size);
  const header = `${lines[headerIndex]}\n${lines[headerIndex + 1]}`;
  const pieces = [];
  let buffer = lines.slice(0, headerIndex + 2).join('\n');
  for (const row of lines.slice(headerIndex + 2)) {
    if (buffer.length + row.length + 1 > size && buffer.length > header.length) {
      pieces.push(buffer);
      buffer = header;
    }
    buffer = `${buffer}\n${row}`;
  }
  return [...pieces, buffer].flatMap((piece) => splitText(piece, size));
}

function splitCodeBlock({ fence, lines }, size) {
  const block = lines.join('\n');
  if (block.length <= size) return [block];
  const opening = lines[0];
  const room = size - opening.length - fence.length - 2;
  const pieces = [];
  let body = [];
  let length = 0;
  const flush = () => {
    if (body.length) pieces.push([opening, ...body, fence].join('\n'));
    body = [];
    length = 0;
  };
  for (const line of lines.slice(1, -1).flatMap((raw) => splitText(raw, room))) {
    if (length + line.length + 1 > room) flush();
    body.push(line);
    length += line.length + 1;
  }
  flush();
  return pieces;
}

function blocksOf(segment, size) {
  if (segment.fence) return splitCodeBlock(segment, size);
  return segment.lines
    .join('\n')
    .split(/\n\s*\n/)
    .filter((block) => block.trim())
    .flatMap((block) => (block.length <= size ? [block] : splitOversizedProse(block, size)));
}

export function splitMarkdown(text, size = REPORT_CHUNK_LENGTH) {
  if (text.length <= size) return text ? [text] : [];
  const chunks = [];
  let buffer = '';
  for (const piece of segmentMarkdown(text).flatMap((segment) => blocksOf(segment, size))) {
    if (buffer && buffer.length + piece.length + 2 > size) {
      chunks.push(buffer);
      buffer = '';
    }
    buffer = buffer ? `${buffer}\n\n${piece}` : piece;
  }
  if (buffer) chunks.push(buffer);
  return chunks;
}
