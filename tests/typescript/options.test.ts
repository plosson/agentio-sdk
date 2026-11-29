import { describe, expect, test } from 'bun:test';
import { buildEnv } from '../../typescript/src/runtime/options';

describe('buildEnv', () => {
  test('inherits the environment, applies home and token, and always turns off auto-update', () => {
    const env = buildEnv({ env: { PATH: '/bin', AGENTIO_NO_AUTO_UPDATE: '0', DROP: undefined }, home: '/h', token: 'agio1.t' });
    expect(env).toEqual({ PATH: '/bin', AGENTIO_NO_AUTO_UPDATE: '1', AGENTIO_HOME: '/h', AGENTIO_TOKEN: 'agio1.t' });
  });

  test('without home or token, the inherited ones stay', () => {
    expect(buildEnv({ env: { AGENTIO_HOME: '/x', AGENTIO_TOKEN: 'y' } })).toEqual({ AGENTIO_HOME: '/x', AGENTIO_TOKEN: 'y', AGENTIO_NO_AUTO_UPDATE: '1' });
  });
});
