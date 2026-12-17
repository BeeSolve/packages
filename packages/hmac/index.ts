import { createHmac, timingSafeEqual } from "node:crypto";

export const hmacAlgorithms = ["SHA256", "SHA384", "SHA512"] as const;

export type HmacAlgorithm = (typeof hmacAlgorithms)[number];

export interface HmacConfig {
  /**
   * Preshared key which is used for signatures. Hex encoded, at least 32 bytes
   * (64 hex characters), for example `openssl rand -hex 32`.
   */
  readonly preSharedKey: string;
  /**
   * Signature algorithm.
   *
   * @default "SHA256"
   */
  readonly algorithm?: HmacAlgorithm;
}

const minKeyBytes = 32;

export class HmacSigner {
  private readonly key: Buffer;
  private readonly algorithm: HmacAlgorithm;

  constructor(config: HmacConfig) {
    const algorithm = config.algorithm ?? "SHA256";
    if (!hmacAlgorithms.includes(algorithm)) {
      throw new Error(`Unsupported HMAC algorithm. Use one of: ${hmacAlgorithms.join(", ")}.`);
    }
    if (!/^(?:[0-9a-fA-F]{2})+$/.test(config.preSharedKey)) {
      throw new Error("HMAC preSharedKey must be a hex encoded string.");
    }
    const key = Buffer.from(config.preSharedKey, "hex");
    if (key.length < minKeyBytes) {
      throw new Error(`HMAC preSharedKey must be at least ${minKeyBytes} bytes.`);
    }
    this.key = key;
    this.algorithm = algorithm;
  }

  /**
   * Signs provided value with HMAC signature.
   */
  readonly sign = (value: string): string => {
    return createHmac(this.algorithm, this.key).update(value).digest("hex");
  };

  /**
   * Verifies if the signature is one of provided value.
   */
  readonly isValidSignature = (props: {
    readonly value: string;
    readonly signature: string;
  }): boolean => {
    const expected = Buffer.from(this.sign(props.value), "hex");
    const presented = Buffer.from(props.signature, "hex");

    if (expected.length !== presented.length) return false;

    return timingSafeEqual(expected, presented);
  };
}
