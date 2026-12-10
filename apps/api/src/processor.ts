const PROCESSOR_URL = process.env.PROCESSOR_URL ?? "http://localhost:8001";

async function fetchProcessor(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  try {
    return await fetch(`${PROCESSOR_URL}${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Python processing service is unavailable at ${PROCESSOR_URL}. ` +
      `Run 'npm run dev' to start all services, or 'npm run dev:processor' separately. (${detail})`,
    );
  }
}

async function parseError(response: Response) {
  const payload = await response.json().catch(() => ({}));
  return payload.detail ?? payload.error ?? `Processor returned HTTP ${response.status}.`;
}

export async function processorJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetchProcessor(path, init ?? {}, 30 * 60 * 1000);
  if (!response.ok) throw new Error(await parseError(response));
  return response.json() as Promise<T>;
}

export async function processorBinary(path: string, body: unknown): Promise<{ bytes: Buffer; contentType: string; filename: string }> {
  const response = await fetchProcessor(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }, 5 * 60 * 1000);
  if (!response.ok) throw new Error(await parseError(response));
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get("content-type") ?? "application/octet-stream",
    filename: response.headers.get("content-disposition")?.match(/filename="?([^";]+)"?/)?.[1] ?? "agent-analysis.xlsx",
  };
}

export async function processorDownload(path: string): Promise<{ bytes: Buffer; contentType: string; filename: string }> {
  const response = await fetchProcessor(path, { method: "GET" }, 5 * 60 * 1000);
  if (!response.ok) throw new Error(await parseError(response));
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get("content-type") ?? "application/octet-stream",
    filename: response.headers.get("content-disposition")?.match(/filename="?([^";]+)"?/)?.[1] ?? "overall-insights.xlsx",
  };
}
