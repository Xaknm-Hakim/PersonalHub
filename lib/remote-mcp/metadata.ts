import { remoteMcpContext } from "@/lib/remote-mcp/config";
import { featureOff, oauthJson } from "@/lib/remote-mcp/responses";

const cacheable = { "Cache-Control": "public, max-age=300" };

export function protectedResourceMetadata() {
  const urls = remoteMcpContext();
  if (!urls) return featureOff();
  return oauthJson(
    {
      resource: urls.resource,
      authorization_servers: [urls.origin],
      scopes_supported: ["read"],
      bearer_methods_supported: ["header"],
      resource_name: "PersonalHub (read-only)"
    },
    200,
    cacheable
  );
}

export function authorizationServerMetadata() {
  const urls = remoteMcpContext();
  if (!urls) return featureOff();
  return oauthJson(
    {
      issuer: urls.origin,
      authorization_endpoint: urls.authorize,
      token_endpoint: urls.token,
      registration_endpoint: urls.register,
      revocation_endpoint: urls.revoke,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["read"],
      authorization_response_iss_parameter_supported: true
    },
    200,
    cacheable
  );
}
