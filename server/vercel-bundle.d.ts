import type { IncomingMessage, ServerResponse } from 'node:http';

declare function handler(req: IncomingMessage, res: ServerResponse): unknown;

export default handler;
