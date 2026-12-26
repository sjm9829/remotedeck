import { describe, expect, it } from 'vitest';
import {
  buildLinkEnvCommand,
  buildMcpConfigSnippet,
  defaultPaneAlias,
  describePanePositions,
  detectQuickLinkMode,
  edgePermissionBetween,
  planQuickLinkEdges,
  resolveLinkApiBase,
} from '../pane-link-ui.js';
import { PRIMARY_PANE_ID, applyLayoutPreset, createSinglePaneTree } from '../pane-tree.js';

describe('pane-link-ui helpers', () => {
  it('describes pane screen positions for 1, 2, and 2x2 layouts', () => {
    const single = createSinglePaneTree('h1');
    expect(describePanePositions(single).get(PRIMARY_PANE_ID)).toBe('전체');

    let seq = 1;
    const nextIds = () => { seq += 1; return { paneId: `pane-${seq}`, splitId: `split-${seq}` }; };
    const cols2 = applyLayoutPreset(single, 'columns2', 'h1', nextIds);
    const pos2 = describePanePositions(cols2);
    expect(pos2.get(PRIMARY_PANE_ID)).toBe('좌');
    expect(pos2.get('pane-2')).toBe('우');

    const grid = applyLayoutPreset(single, 'grid2x2', 'h1', nextIds);
    const pos4 = describePanePositions(grid);
    expect([...pos4.values()]).toEqual(['좌상', '우상', '좌하', '우하']);
  });

  it('plans hub and mesh bidirectional quick-link edges', () => {
    expect(planQuickLinkEdges(['s1', 's2', 's3'], 'hub')).toEqual([
      { fromSessionId: 's1', toSessionId: 's2', permission: 'bidirectional' },
      { fromSessionId: 's1', toSessionId: 's3', permission: 'bidirectional' },
    ]);
    expect(planQuickLinkEdges(['s1', 's2', 's3'], 'mesh')).toEqual([
      { fromSessionId: 's1', toSessionId: 's2', permission: 'bidirectional' },
      { fromSessionId: 's1', toSessionId: 's3', permission: 'bidirectional' },
      { fromSessionId: 's2', toSessionId: 's3', permission: 'bidirectional' },
    ]);
    expect(planQuickLinkEdges(['s1'], 'hub')).toEqual([]);
  });

  it('detects active quick-link mode from current edges', () => {
    const ids = ['s1', 's2', 's3', 's4'];
    expect(detectQuickLinkMode(ids, [])).toBe('none');
    expect(detectQuickLinkMode(ids, planQuickLinkEdges(ids, 'hub'))).toBe('hub');
    expect(detectQuickLinkMode(ids, planQuickLinkEdges(ids, 'mesh'))).toBe('mesh');
    expect(detectQuickLinkMode(ids, [{ fromSessionId: 's1', toSessionId: 's2', permission: 'send' }])).toBe('custom');
  });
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
