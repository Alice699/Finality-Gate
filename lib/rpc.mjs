export const QMS_CHAIN_ID = 19480n;
export const QMS_RPC = 'https://rpc.testnet.qms.finance';

export function createRpc(url = QMS_RPC, { timeoutMs = 12000, transport = fetch } = {}) {
  let sequence = 0;
  return async (method, params = []) => {
    const id = ++sequence;
    const response = await transport(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const payload = await response.json();
    if (payload?.jsonrpc !== '2.0' || payload.id !== id) {
      throw new Error('Invalid RPC envelope for ' + method);
    }
    if (payload.error) {
      const error = new Error('RPC error for ' + method);
      error.rpcCode = payload.error.code;
      error.rpcData = payload.error.data;
      throw error;
    }
    if (!Object.hasOwn(payload, 'result')) throw new Error('Missing RPC result for ' + method);
    return payload.result;
  };
}
