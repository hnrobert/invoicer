// RFC 9728: what /mcp is and where a client signs in. Named in the
// WWW-Authenticate header of every 401 from /mcp.
export default defineEventHandler(() =>
  protectedResourceMetadata(publicBaseUrl()),
);
