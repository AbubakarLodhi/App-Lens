/** Human-readable messages for failed API HTTP status codes. */

const API_STATUS_MESSAGES = {
  400: "Bad Request — the API rejected the request (invalid params or body)",
  401: "Unauthorized — authentication is required or the token/session is invalid",
  403: "Forbidden — the API denied access (permissions or blocked)",
  404: "Not Found — this API endpoint does not exist",
  405: "Method Not Allowed — this HTTP method is not supported on this endpoint",
  408: "Request Timeout — the API took too long to respond",
  409: "Conflict — the request conflicts with the current server state",
  410: "Gone — this API resource was permanently removed",
  415: "Unsupported Media Type — Content-Type is not accepted by the API",
  422: "Unprocessable Entity — validation failed on the request data",
  429: "Too Many Requests — rate limited; try again later",
  500: "Internal Server Error — the API server crashed or misconfigured",
  501: "Not Implemented — the API does not support this feature",
  502: "Bad Gateway — upstream service behind the API failed",
  503: "Service Unavailable — the API is temporarily down or overloaded",
  504: "Gateway Timeout — upstream service behind the API timed out",
};

/**
 * @param {number | null | undefined} status
 * @param {{ expectedStatus?: number | null, context?: "scan" | "test" }} [options]
 */
export function messageForApiStatus(status, options = {}) {
  const { expectedStatus = null, context = "scan" } = options;

  if (status == null || status === 0) {
    return context === "test"
      ? "No HTTP status received — network error or request blocked"
      : "No HTTP status received — API call failed before a response";
  }

  const code = Number(status);
  const named = API_STATUS_MESSAGES[code];
  const detail = named || (
    code >= 500
      ? "Server Error — the API backend failed"
      : code >= 400
        ? "Client Error — the API rejected the request"
        : code >= 300
          ? "Redirect — unexpected redirect response for this API call"
          : "Unexpected response"
  );

  const base = `HTTP ${code} ${detail}`;

  if (
    typeof expectedStatus === "number" &&
    Number.isFinite(expectedStatus) &&
    expectedStatus !== code
  ) {
    return `${base}. Expected status ${expectedStatus}, got ${code}.`;
  }

  return base;
}
