export const MAX_CHUNK_LENGTH = 4000;

export function splitText(text, maxLength = MAX_CHUNK_LENGTH) {
  const chunks = [];
  let rest = text;
  while (rest.length > maxLength) {
    const cut = findCutIndex(rest, maxLength);
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest.length > 0 || chunks.length === 0) chunks.push(rest);
  return chunks;
}

function findCutIndex(text, maxLength) {
  const lastNewline = text.lastIndexOf('\n', maxLength);
  if (lastNewline > maxLength / 2) return lastNewline;
  const lastCodeUnit = text.charCodeAt(maxLength - 1);
  const splitsSurrogatePair = lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff;
  return splitsSurrogatePair ? maxLength - 1 : maxLength;
}
