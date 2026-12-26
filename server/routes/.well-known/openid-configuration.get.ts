// Some clients look here first; the same metadata as oauth-authorization-server.
export default defineEventHandler(() =>
  authorizationServerMetadata(publicBaseUrl()),
);
