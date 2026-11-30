# ADR-002: IoT Core Behind CloudFront With Cookie Authentication

## Status

Accepted

## Context

Browsers connect to AWS IoT Core over MQTT on WebSocket. The apps in this repo authenticate with an HttpOnly session cookie (`__Host-SID`). JavaScript cannot read that cookie, and the IoT endpoint is on a different origin than the app, so the browser would not send the cookie to it.

IoT custom authorizers can read HTTP headers on the WebSocket handshake (`protocolData.http.headers`). They select the authorizer by the `x-amz-customauthorizer-name` header or query string parameter.

Spikes showed that a CloudFront behavior pointing at the `iot:Data-ATS` endpoint passes WebSocket upgrades, and that the session cookie then reaches the authorizer Lambda.

## Decision

Serve the IoT endpoint from the app's own CloudFront distribution at `/mqtt` (`Realtime.addToDistribution`):

- The origin is the IoT data endpoint, found with an `AwsCustomResource` calling `Iot.describeEndpoint`. Protocol is HTTPS only, read and keepalive timeouts are 60 seconds.
- The authorizer name is passed as a query string parameter. A viewer-request CloudFront Function (JS 2.0) replaces the whole query string with `x-amz-customauthorizer-name=<name>`.
- A minimal origin request policy forwards only the cookies the authorizer asks for (`RealtimeAuthorizerFunction.cookies`), the four `Sec-WebSocket-*` headers and the `x-amz-customauthorizer-name` query string.
- The cache policy is `CACHING_DISABLED` and all HTTP methods are allowed.
- The browser sends the cookie on the handshake, and the authorizer authenticates from it. No token exchange happens before connecting.

## Rationale

### 1. The HttpOnly cookie stays unreadable by scripts

Authentication does not require exposing a token to JavaScript. XSS cannot exfiltrate a credential that it cannot read.

### 2. No token round trip

The client connects directly. There is no endpoint to mint, store, expire or rate limit short-lived tokens.

### 3. Query string instead of header for the authorizer name

CloudFront rejects `x-amz-*` custom origin headers at synth time. A viewer-request function that sets the query string avoids that, and replacing the query string means a client cannot select a different authorizer.

### 4. Minimal forwarding

Forwarding only the needed cookies and headers keeps unrelated cookies away from the IoT endpoint and keeps the authorizer event small.

## Consequences

- The app needs a CloudFront distribution. `Realtime.addToDistribution` can be called once per construct.
- A connection without a valid session closes without a CONNACK, and paho reports the same error code as a network drop. The client cannot distinguish them and relies on backoff.
- IoT re-runs the authorizer lazily with the original handshake headers, so a rotated session cookie makes the next refresh fail and the connection closes. The client reconnects with the new cookie.
- The authorizer name is derived from the construct path with `Names.uniqueResourceName`, at most 128 characters. It is embedded in the CloudFront Function code.

## Alternatives Considered

### Default account authorizer

IoT can use a default authorizer when the request names none. It is one per account and region, so it cannot isolate apps and stages. A named authorizer per `Realtime` keeps each app's authorizer, policy and scope separate.

### Custom IoT domain configuration with its own certificate

A custom domain for IoT lets the app use a first-party host name. It needs an ACM certificate and DNS records per domain. The IoT host would still differ from the app host, and `__Host-` cookies are sent only to the exact host that set them (the prefix forbids a `Domain` attribute), so the session cookie would not reach it. CloudFront reuses the app's existing domain and certificate.

### Token endpoint

The app issues a short-lived token that the client passes as a query string or header. This adds a round trip, a token lifecycle and a credential visible to JavaScript.
