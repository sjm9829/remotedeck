#!/usr/bin/env node
// rd-link — CLI for RemoteDeck's inter-pane agent communication API.
// 100% unit-testable: runCli(argv, deps) never touches process.env/stdout
// unless no deps are given.

import { pathToFileURL } from 'node:url';
import type {
  PaneAgentStatus,
  PaneLinkMessage,
  PaneLinkPeerView,
} from '@remotedeck/types';
import { configFromEnv, RdLinkClient } from './client.js';
import { startMcpStdioServer } from './mcp.js';

export interface RunCliDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  stdout?: (s: string) => void;
  stderr?: (s: string) => void;
  runMcp?: () => Promise<void>;
}

const HELP_TEXT = `rd-link - RemoteDeck inter-pane agent CLI

Usage:
  rd-link peers [--json]
  rd-link send <alias> <message...> [--kind message|task|reply] [--pty] [--no-submit] [--json]
  rd-link tail <alias> [-n <lines> | --lines <lines>] [--json]
  rd-link inbox [--since <id>] [--wait [seconds]] [--json]
  rd-link status <active|idle|waiting|done> [note...] [--json]
  rd-link mcp
  rd-link help

Environment:
  REMOTEDECK_LINK_URL     RemoteDeck server base URL
  REMOTEDECK_LINK_TOKEN   Scoped link token for this pane
`;

interface ParsedArgs {
  flags: Map<string, string | boolean>;
  positional: string[];
}

type FlagSpec = Record<string, 'flag' | 'value' | 'optional-value'>;

function parseArgs(argv: string[], spec: FlagSpec): ParsedArgs {
  const flags = new Map<string, string | boolean>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const kind = spec[arg];
    if (kind === undefined) {
      if (arg.startsWith('-') && arg !== '-') {
        throw new UsageError(`unknown option: ${arg}`);
      }
      positional.push(arg);
      continue;
    }
    if (kind === 'flag') {
      flags.set(arg, true);
      continue;
    }
    const next = argv[i + 1];
    if (kind === 'value') {
      if (next === undefined) throw new UsageError(`option ${arg} requires a value`);
      flags.set(arg, next);
      i++;
      continue;
    }
    if (next !== undefined && !next.startsWith('-')) {
      flags.set(arg, next);
      i++;
    } else {
      flags.set(arg, true);
    }
  }
  return { flags, positional };
}

class UsageError extends Error {}

function requireNumber(v: string | boolean | undefined, name: string): number {
  const n = Number(v);
  if (v === undefined || typeof v === 'boolean' || !Number.isInteger(n) || n < 1) {
    throw new UsageError(`${name} must be a positive integer`);
  }
  return n;
}

function requireArg(positional: string[], index: number, name: string): string {
  const v = positional[index];
  if (v === undefined) throw new UsageError(`missing required argument: ${name}`);
  return v;
}

export async function runCli(argv: string[], deps: RunCliDeps = {}): Promise<number> {
  const out = deps.stdout ?? ((s: string) => process.stdout.write(`${s}\n`));
  const errOut = deps.stderr ?? ((s: string) => process.stderr.write(`${s}\n`));
  const [cmd, ...rest] = argv;

  try {
    if (cmd === undefined || cmd === 'help' || cmd === '--help' || cmd === '-h') {
      out(HELP_TEXT);
      return cmd === undefined ? 1 : 0;
    }

    if (cmd === 'mcp') {
      if (deps.runMcp) {
        await deps.runMcp();
      } else {
        await startMcpStdioServer();
      }
      return 0;
    }

    const config = configFromEnv(deps.env ?? process.env);
    const client = new RdLinkClient({ ...config, fetchImpl: deps.fetchImpl });

    switch (cmd) {
      case 'peers': {
        const { flags } = parseArgs(rest, { '--json': 'flag' });
        const peers = await client.listPeers();
        if (flags.get('--json')) out(JSON.stringify(peers, null, 2));
        else for (const p of peers) out(formatPeer(p));
        return 0;
      }

      case 'send': {
        const { flags, positional } = parseArgs(rest, {
          '--kind': 'value',
          '--pty': 'flag',
          '--no-submit': 'flag',
          '--json': 'flag',
        });
        const alias = requireArg(positional, 0, 'alias');
        const body = positional.slice(1).join(' ');
        if (!body) throw new UsageError('missing message body');
        const kind = flags.get('--kind');
        if (typeof kind === 'string' && !['message', 'task', 'reply'].includes(kind)) {
          throw new UsageError('--kind must be message|task|reply');
        }
        const message = await client.send(alias, {
          body,
          ...(typeof kind === 'string' ? { kind: kind as 'message' | 'task' | 'reply' } : {}),
          ...(flags.has('--pty') ? { pty: true } : {}),
          ...(flags.has('--no-submit') ? { submit: false } : {}),
        });
        if (flags.get('--json')) out(JSON.stringify(message, null, 2));
        else out(`sent ${message.id} to ${alias}`);
        return 0;
      }

      case 'tail': {
        const { flags, positional } = parseArgs(rest, {
          '-n': 'value',
          '--lines': 'value',
          '--json': 'flag',
        });
        const alias = requireArg(positional, 0, 'alias');
        const linesValue = flags.get('-n') ?? flags.get('--lines');
        const lines = linesValue === undefined ? undefined : requireNumber(linesValue, 'lines');
        const result = await client.tail(alias, lines);
        if (flags.get('--json')) out(JSON.stringify(result, null, 2));
        else out(result.output.replace(/\n$/, ''));
        return 0;
      }

      case 'inbox': {
        const { flags, positional } = parseArgs(rest, {
          '--since': 'value',
          '--wait': 'optional-value',
          '--json': 'flag',
        });
        if (positional.length > 0) throw new UsageError(`unexpected argument: ${positional[0]}`);
        const sinceId = flags.get('--since');
        const waitSeconds = flags.has('--wait')
          ? typeof flags.get('--wait') === 'string' ? Number(flags.get('--wait')) : 30
          : 0;
        if (!Number.isInteger(waitSeconds) || waitSeconds < 0) throw new UsageError('--wait must be a non-negative integer');
        const messages = await client.inbox({
          ...(typeof sinceId === 'string' ? { sinceId } : {}),
          ...(waitSeconds > 0 ? { waitMs: waitSeconds * 1000 } : {}),
        });
        if (flags.get('--json')) out(JSON.stringify(messages, null, 2));
        else if (messages.length === 0) out('(no new messages)');
        else for (const m of messages) out(formatMessage(m));
        return 0;
      }

      case 'status': {
        const { flags, positional } = parseArgs(rest, { '--json': 'flag' });
        const status = requireArg(positional, 0, 'status');
        if (!['active', 'idle', 'waiting', 'done'].includes(status)) {
          throw new UsageError('status must be active|idle|waiting|done');
        }
        const note = positional.slice(1).join(' ');
        const member = await client.reportStatus(status as PaneAgentStatus, note || undefined);
        if (flags.get('--json')) out(JSON.stringify(member, null, 2));
        else out(`${member.alias} -> ${member.status}${member.note ? ` (${member.note})` : ''}`);
        return 0;
      }

      default:
        errOut(`unknown command: ${cmd}\n\n${HELP_TEXT}`);
        return 1;
    }
  } catch (e) {
    errOut(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

function formatPeer(p: PaneLinkPeerView): string {
  const perms = [p.canRead ? 'read' : null, p.canSend ? 'send' : null].filter(Boolean).join(',') || 'none';
  const note = p.note ? ` — ${p.note}` : '';
  return `${p.alias}\t${p.role}\t${p.status}${note}\t[${perms}]`;
}

function formatMessage(m: PaneLinkMessage): string {
  return `[${m.id}] ${m.kind} from ${m.fromAlias}: ${m.body}`;
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  void runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
