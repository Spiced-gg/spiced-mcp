#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { resolveApiOrigin, SpicedClient } from './client.js';
import { createServer } from './server.js';
import { SERVER_NAME, VERSION } from './version.js';

// stdout carries protocol messages only. Everything a person reads goes to stderr.

let origin: string;
try {
    origin = resolveApiOrigin();
} catch (error) {
    console.error(`${SERVER_NAME}: ${error instanceof Error ? error.message : 'invalid SPICED_API_ORIGIN'}`);
    process.exit(1);
}

// One client for the life of the process, so its cache is shared by every tool call.
const client = new SpicedClient({ origin });
const handle = serveStdio(() => createServer(client));

console.error(`${SERVER_NAME} ${VERSION} running on stdio, reading ${origin}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        void handle.close().finally(() => process.exit(0));
    });
}
