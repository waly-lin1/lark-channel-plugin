const TEXT_INPUT_SCHEMA = {
  type: 'object',
  properties: { text: { type: 'string', description: 'Plain text message' } },
  required: ['text'],
};

export const MESSAGE_TOOLS = [
  { name: 'reply', description: 'Reply in the most recent authorized Lark conversation', inputSchema: TEXT_INPUT_SCHEMA },
  { name: 'notify', description: 'Send a Lark direct message to the owner', inputSchema: TEXT_INPUT_SCHEMA },
];
