/**
 * Minimal zero-dependency MCP stdio JSON-RPC 2.0 server transport.
 * Supports both newline-delimited JSON-RPC (MCP 2024-11-05+) and Content-Length framing.
 */

const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];

function negotiateProtocolVersion(requested) {
  if (typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)) {
    return requested;
  }
  return SUPPORTED_PROTOCOL_VERSIONS[0];
}

export function startMcpStdioServer({
  serverInfo,
  tools,
  callTool,
  onShutdown,
  input = process.stdin,
  output = process.stdout,
}) {
  let framing = 'newline';
  let buffer = Buffer.alloc(0);
  let closed = false;

  const sendMessage = (msg) => {
    if (closed) return;
    const json = JSON.stringify(msg);
    if (framing === 'content-length') {
      const byteLength = Buffer.byteLength(json, 'utf8');
      output.write(`Content-Length: ${byteLength}\r\n\r\n${json}`);
    } else {
      output.write(`${json}\n`);
    }
  };

  const sendResult = (id, result) => sendMessage({ jsonrpc: '2.0', id, result });
  const sendError = (id, code, message, data) => {
    const error = { code, message };
    if (data !== undefined) error.data = data;
    sendMessage({ jsonrpc: '2.0', id, error });
  };

  const handleRequest = async (msg) => {
    if (!msg || typeof msg !== 'object') {
      return;
    }
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== null;
    const { id, method, params } = msg;

    // Notifications (no id) require no response.
    if (!hasId) {
      return;
    }

    if (typeof method !== 'string') {
      sendError(id, -32600, 'Invalid Request: missing method');
      return;
    }

    try {
      switch (method) {
        case 'initialize':
          sendResult(id, {
            protocolVersion: negotiateProtocolVersion(params?.protocolVersion),
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo,
          });
          return;
        case 'ping':
          sendResult(id, {});
          return;
        case 'tools/list':
          sendResult(id, { tools });
          return;
        case 'resources/list':
          sendResult(id, { resources: [] });
          return;
        case 'prompts/list':
          sendResult(id, { prompts: [] });
          return;
        case 'tools/call': {
          const toolName = params?.name;
          const args = params?.arguments ?? {};
          if (typeof toolName !== 'string' || !toolName) {
            sendError(id, -32602, 'Invalid params: tool name is required');
            return;
          }
          try {
            const payload = await callTool(toolName, args);
            sendResult(id, {
              content: [
                {
                  type: 'text',
                  text:
                    typeof payload === 'string'
                      ? payload
                      : JSON.stringify(payload, null, 2),
                },
              ],
              isError: false,
            });
          } catch (toolErr) {
            const message = toolErr instanceof Error ? toolErr.message : String(toolErr);
            sendResult(id, {
              content: [{ type: 'text', text: message }],
              isError: true,
            });
          }
          return;
        }
        default:
          sendError(id, -32601, `Method not found: ${method}`);
      }
    } catch (err) {
      sendError(id, -32603, err instanceof Error ? err.message : String(err));
    }
  };

  let processingChain = Promise.resolve();
  const enqueue = (rawJson) => {
    const trimmed = rawJson.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      sendError(null, -32700, `Parse error: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    processingChain = processingChain
      .then(() => handleRequest(parsed))
      .catch((err) => {
        process.stderr.write(`[voice-stt] unhandled request error: ${err?.stack || err}\n`);
      });
  };

  const drainBuffer = () => {
    while (buffer.length > 0) {
      const headerMatch = buffer.subarray(0, 64).toString('ascii').match(/^Content-Length:\s*(\d+)/i);
      if (headerMatch) {
        framing = 'content-length';
        const sepIdx = buffer.indexOf('\r\n\r\n');
        const altSepIdx = sepIdx === -1 ? buffer.indexOf('\n\n') : -1;
        const headerEnd = sepIdx !== -1 ? sepIdx : altSepIdx;
        const sepLen = sepIdx !== -1 ? 4 : 2;
        if (headerEnd === -1) return;
        const headers = buffer.subarray(0, headerEnd).toString('ascii');
        const match = headers.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(headerEnd + sepLen);
          continue;
        }
        const length = Number.parseInt(match[1], 10);
        const messageStart = headerEnd + sepLen;
        if (buffer.length < messageStart + length) return;
        const body = buffer.subarray(messageStart, messageStart + length).toString('utf8');
        buffer = buffer.subarray(messageStart + length);
        enqueue(body);
      } else {
        const newlineIdx = buffer.indexOf(0x0a);
        if (newlineIdx === -1) return;
        const line = buffer.subarray(0, newlineIdx).toString('utf8');
        buffer = buffer.subarray(newlineIdx + 1);
        enqueue(line);
      }
    }
  };

  const shutdown = () => {
    if (closed) return;
    closed = true;
    try {
      onShutdown?.();
    } catch {
      // ignore
    }
  };

  input.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    drainBuffer();
  });

  input.on('end', () => {
    if (buffer.length > 0) {
      enqueue(buffer.toString('utf8'));
      buffer = Buffer.alloc(0);
    }
    processingChain.finally(() => shutdown());
  });

  return { shutdown };
}
