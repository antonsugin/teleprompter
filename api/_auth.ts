import { createHash, timingSafeEqual } from "node:crypto";

export function jsonResponse(
  payload: Record<string, unknown>,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Constant-time PIN verification against server env APP_ACCESS_PIN.
 * Hashing both values first prevents leaking even PIN length via timing.
 */
export function verifyPin(request: Request): Response | null {
  const expectedPin = process.env.APP_ACCESS_PIN?.trim();
  if (!expectedPin) {
    return jsonResponse(
      {
        error: "Server access PIN is not configured",
        code: "PIN_NOT_CONFIGURED",
      },
      500
    );
  }

  const providedPin = request.headers.get("x-app-pin")?.trim() ?? "";
  if (!providedPin) {
    return jsonResponse(
      {
        error: "Invalid or missing PIN",
        code: "INVALID_PIN",
      },
      401
    );
  }

  const expectedHash = sha256Digest(expectedPin);
  const providedHash = sha256Digest(providedPin);
  if (!timingSafeEqual(expectedHash, providedHash)) {
    return jsonResponse(
      {
        error: "Invalid or missing PIN",
        code: "INVALID_PIN",
      },
      401
    );
  }

  return null;
}
