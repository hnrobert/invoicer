// RFC 8414: the authorization server's endpoints.
export default defineEventHandler(() =>
  authorizationServerMetadata(publicBaseUrl()),
);
