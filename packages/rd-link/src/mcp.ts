#!/usr/bin/env node
// rd-link-mcp — zero-dependency MCP (Model Context Protocol) stdio server
// exposing the /api/link/peer/* API as tools over newline-delimited JSON-RPC 2.0.

import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import type { PaneAgentStatus } from '@remotedeck/types';
import { RdLinkClient, configFromEnv } from './client.js';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'rd-link-mcp', version: '0.1.0' } as const;

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

interface ToolDef {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

const TOOLS: ToolDef[] = [
  {
    name: 'list_peers',
    description: 'List the peer panes visible to this agent pane in its link group.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'send_to_peer',
    description: 'Send a message (or pty keystrokes) to a peer pane identified by its alias.',
    inputSchema: {
      type: 'object',
      properties: {
        alias: { type: 'string', description: 'Alias of the target peer pane.' },
        body: { type: 'string', description: 'Message body text.' },
        kind: { type: 'string', enum: ['message', 'task', 'reply'], description: 'Message kind (default: message).' },
        pty: { type: 'boolean', description: 'Deliver as pty input instead of a mailbox message.' },
        submit: { type: 'boolean', description: 'Press Enter after pty input (default: true).' },
      },
      required: ['alias', 'body'],
    },
  },
  {
    name: 'read_peer_output',
    description: 'Read the last N lines of a peer pane terminal output.',
    inputSchema: {
      type: 'object',
      properties: {
        alias: { type: 'string', description: 'Alias of the target peer pane.' },
        lines: { type: 'integer', minimum: 1, maximum: 500, description: 'Number of lines to read.' },
      },
      required: ['alias'],
    },
  },
  {
    name: 'read_inbox',
    description: 'Read new mailbox messages for this pane. Optionally wait for messages to arrive.',
    inputSchema: {
      type: 'object',
      properties: {
        sinceId: { type: 'string', description: 'Only return messages newer than this message id.' },
        waitSeconds: { type: 'integer', minimum: 0, description: 'Poll up to this many seconds until at least one message arrives (default: 0).' },
      },
    },
  },
  {
    name: 'report_status',
    description: 'Report this pane liveness status to the link group.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['active', 'idle', 'waiting', 'done'], description: 'Liveness status.' },
        note: { type: 'string', description: 'Optional short human-readable note.' },
      },
      required: ['status'],
    },
  },
];

export interface McpHandler {
  handleMessage: (rawLine: string) => Promise<string | null>;
}

export function createMcpHandler(client: RdLinkClient): McpHandler {
  async function handleMessage(rawLine: string): Promise<string | null> {
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(rawLine) as JsonRpcRequest;
      if (req === null || typeof req !== 'object') throw new Error('not an object');
    } catch {
      return errorResponse(null, -32700, 'Parse error');
    }

    const { id, method, params } = req;
    // Notifications (no id) never get a response.
    if (id === undefined) return null;

    try {
      switch (method) {
        case 'initialize':
          return resultResponse(id, {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          });

        case 'ping':
          return resultResponse(id, {});

        case 'tools/list':
          return resultResponse(id, { tools: TOOLS });

        case 'notifications/initialized':
          return null;

        case 'tools/call': {
          const p = (params ?? {}) as { name?: unknown; arguments?: unknown };
          if (typeof p.name !== 'string') {
            return errorResponse(id, -32602, 'Invalid params: tools/call requires a tool name');
          }
          const args = (p.arguments ?? {}) as Record<string, unknown>;
          const result = await callTool(client, p.name, args);
          return resultResponse(id, result);
        }

        default:
          return errorResponse(id, -32601, `Method not found: ${String(method)}`);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.startsWith('invalid-params: ')) {
        return errorResponse(id, -32602, message.slice('invalid-params: '.length));
      }
      // Tool execution failure: report as an error result instead of crashing.
      return resultResponse(id, {
        content: [{ type: 'text', text: message }],
        isError: true,
      });
    }
  }

  return { handleMessage };
}

async function callTool(
  client: RdLinkClient,
  name: string,
  args: Record<string, unknown>,
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
  const argString = (key: string): string | undefined => {
    const v = args[key];
    return v === undefined ? undefined : String(v);
  };
  const argBool = (key: string): boolean | undefined => {
    const v = args[key];
    if (v === undefined) return undefined;
    if (typeof v === 'boolean') return v;
    if (v === 'true') return true;
    if (v === 'false') return false;
    throw new Error(`invalid-params: ${key} must be a boolean`);
  };
  const argInt = (key: string): number | undefined => {
    const v = args[key];
    if (v === undefined) return undefined;
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isInteger(n)) throw new Error(`invalid-params: ${key} must be an integer`);
    return n;
  };

  switch (name) {
    case 'list_peers':
      return textResult(JSON.stringify(await client.listPeers(), null, 2));

    case 'send_to_peer': {
      const alias = argString('alias');
      const body = argString('body');
      if (!alias) throw new Error('invalid-params: alias is required');
      if (body === undefined) throw new Error('invalid-params: body is required');
      const kind = argString('kind');
      if (kind !== undefined && !['message', 'task', 'reply'].includes(kind)) {
        throw new Error('invalid-params: kind must be message|task|reply');
      }
      const pty = argBool('pty');
      const submit = argBool('submit');
      const message = await client.send(alias, {
        body,
        ...(kind !== undefined ? { kind: kind as 'message' | 'task' | 'reply' } : {}),
        ...(pty !== undefined ? { pty } : {}),
        ...(submit !== undefined ? { submit } : {}),
      });
      return textResult(JSON.stringify(message, null, 2));
    }

    case 'read_peer_output': {
      const alias = argString('alias');
      if (!alias) throw new Error('invalid-params: alias is required');
      const lines = argInt('lines');
      const result = await client.tail(alias, lines);
      return textResult(result.output);
    }

    case 'read_inbox': {
      const sinceId = argString('sinceId');
      const waitSeconds = argInt('waitSeconds');
      const messages = await client.inbox({
        ...(sinceId !== undefined ? { sinceId } : {}),
        ...(waitSeconds !== undefined ? { waitMs: waitSeconds * 1000 } : {}),
      });
      return textResult(JSON.stringify(messages, null, 2));
    }

    case 'report_status': {
      const status = argString('status');
      if (!status || !['active', 'idle', 'waiting', 'done'].includes(status)) {
        throw new Error('invalid-params: status must be active|idle|waiting|done');
      }
      const note = argString('note');
      const member = await client.reportStatus(status as PaneAgentStatus, note);
      return textResult(JSON.stringify(member, null, 2));
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function textResult(text: string): { content: Array<{ type: 'text'; text: string }> } {
  return { content: [{ type: 'text', text }] };
}

function resultResponse(id: unknown, result: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}

function errorResponse(id: unknown, code: number, message: string): string {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
}

export async function startMcpStdioServer(client?: RdLinkClient): Promise<void> {
  const handler = createMcpHandler(client ?? new RdLinkClient(configFromEnv()));
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    if (line.trim() === '') continue;
    const response = await handler.handleMessage(line);
    if (response !== null) process.stdout.write(`${response}\n`);
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  void startMcpStdioServer();
}
