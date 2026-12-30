const DEFAULT_CAPACITY = 1000;

export class MessageDeduplicator {
  constructor(capacity = DEFAULT_CAPACITY) {
    this.capacity = capacity;
    this.seen = new Set();
  }

  isDuplicate(messageId) {
    if (this.seen.has(messageId)) return true;
    this.seen.add(messageId);
    if (this.seen.size > this.capacity) {
      this.seen.delete(this.seen.values().next().value);
    }
    return false;
  }
}
