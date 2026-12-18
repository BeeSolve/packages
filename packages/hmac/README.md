# HMAC signer

Simple helper for creating and validating HMAC signatures.

Installation:

```bash
bun install @beesolve/hmac
```

## Usage

```ts
import { HmacSigner } from "@beesolve/hmac";

const hmac = new HmacSigner({
  preSharedKey: process.env.HMAC_KEY!, // hex, at least 32 bytes, e.g. `openssl rand -hex 32`
});

const data = JSON.stringify({ your: "data" });

const signature = hmac.sign(data);

console.log(hmac.isValidSignature({ value: data, signature })); // true
console.log(hmac.isValidSignature({ value: data, signature: "invalid signature" })); // false
```

`preSharedKey` must be hex encoded and at least 32 bytes (64 hex characters); the constructor throws otherwise. `algorithm` is `"SHA256"` (default), `"SHA384"` or `"SHA512"`.

### Signed URLs

Sign a URL with an expiry and verify it later. The query parameters are sorted by UTF-16 code unit before signing (independent of locale), so the signature is stable regardless of parameter order.

```ts
import { HmacSigner } from "@beesolve/hmac";
import { ensureValidUrl, signUrl, SignedUrlError } from "@beesolve/hmac/url";

const hmac = new HmacSigner({ preSharedKey: process.env.HMAC_KEY! });

const signed = signUrl({
  url: new URL("https://example.com/download?file=report.pdf"),
  expiresInSeconds: 300,
  hmac,
});

try {
  ensureValidUrl({ url: new URL(signed), hmac });
  // URL is valid
} catch (error) {
  if (error instanceof SignedUrlError) {
    console.log(error.code); // e.g. "EXPIRED" | "INVALID_SIGNATURE"
  }
}
```

`ensureValidUrl` returns nothing on success and throws a `SignedUrlError` otherwise. The `code` field is one of `SignedUrlErrorCode`: `MISSING_SIGNATURE`, `MISSING_EXPIRES_AT`, `MALFORMED_EXPIRES_AT`, `EXPIRED`, or `INVALID_SIGNATURE`.
