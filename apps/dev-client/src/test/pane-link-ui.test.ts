import { describe, expect, it } from 'vitest';
import {
  buildLinkEnvCommand,
  buildMcpConfigSnippet,
  defaultPaneAlias,
  edgePermissionBetween,
  resolveLinkApiBase,
} from '../pane-link-ui.js';
import { PRIMARY_PANE_ID } from '../pane-tree.js';

describe('pane-link-ui helpers', () => {
  it('builds a valid MCP server config JSON snippet', () => {
    const raw = buildMcpConfigSnippet({
      baseUrl: 'https://wb.example/remotedeck',
      token: 'tok-abc',
      alias: 'worker-1',
      groupId: 'tab-9',
    });
    const parsed = JSON.parse(raw);
    expect(parsed.mcpServers['rd-link']).toEqual({
      command: 'rd-link-mcp',
      env: {
        REMOTEDECK_LINK_URL: 'https://wb.example/remotedeck',
        REMOTEDECK_LINK_TOKEN: 'tok-abc',
        REMOTEDECK_PANE_ALIAS: 'worker-1',
        REMOTEDECK_LINK_GROUP: 'tab-9',
      },
    });
  });
  it('assigns lead to primary pane and numbered pane aliases to others', () => {
    expect(defaultPaneAlias(PRIMARY_PANE_ID, 0)).toBe('lead');
    expect(defaultPaneAlias('pane-2', 1)).toBe('pane-2');
    expect(defaultPaneAlias('pane-5', 2)).toBe('pane-3');
  });

  it('builds a single-line shell export with safe single-quote escaping', () => {
    const cmd = buildLinkEnvCommand({
      baseUrl: 'https://host.example/remotedeck',
      token: 'tok123',
      alias: "dev's-pane",
      groupId: 'tab-1',
    });
    expect(cmd).toBe(
      "export REMOTEDECK_LINK_URL='https://host.example/remotedeck' REMOTEDECK_LINK_TOKEN='tok123' REMOTEDECK_PANE_ALIAS='dev'\\''s-pane' REMOTEDECK_LINK_GROUP='tab-1'",
    );
  });

  it('resolves full URLs and same-origin path prefixes cleanly', () => {
    expect(resolveLinkApiBase('http://localhost:4100/', 'https://ignored.example')).toBe('http://localhost:4100');
    expect(resolveLinkApiBase('/remotedeck/', 'https://wb.example/')).toBe('https://wb.example/remotedeck');
    expect(resolveLinkApiBase('', 'https://wb.example')).toBe('https://wb.example');
  });

  it('looks up directed edge permissions', () => {
    const edges = [
      { fromSessionId: 's1', toSessionId: 's2', permission: 'send' as const },
      { fromSessionId: 's2', toSessionId: 's3', permission: 'bidirectional' as const },
    ];
    expect(edgePermissionBetween(edges, 's1', 's2')).toBe('send');
    expect(edgePermissionBetween(edges, 's2', 's1')).toBe('');
    expect(edgePermissionBetween(edges, 's2', 's3')).toBe('bidirectional');
  });
});
