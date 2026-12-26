// The path-specific form of the protected-resource metadata (RFC 9728 §3.1).
export default defineEventHandler(() =>
  protectedResourceMetadata(publicBaseUrl()),
);
